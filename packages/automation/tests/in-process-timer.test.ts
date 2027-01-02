import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    AUTOMATION_WORKFLOW_KINDS,
    createBuiltinAutomationHandlers,
    createDurableAutomation,
    createInMemoryDurableAutomationStore,
    createJsonFileDurableAutomationStore,
    evaluateRenewalLookahead,
    NonRetryableAutomationError,
    validateDurableAutomationState,
    type AutomationHandler,
    type AutomationWorkflowKind,
    type DurableAutomation,
    type DurableJob,
    type DurableJobDefinition,
} from '../src/durable-automation.js';
import {
    AUTOMATION_TIMER_INTERVAL_MS,
    AUTOMATION_TIMER_INTERVAL_SECONDS,
    AUTOMATION_TIMER_TEMPLATES,
    createAutomationTimer,
    defineAllowlistedTimerJob,
    timerJobEligibility,
    type AutomationTimer,
} from '../src/in-process-timer.js';

// 2027-01-01 00:00 IST (Asia/Kolkata, UTC+05:30).
const T0 = '2026-12-31T18:30:00.000Z';

function at(minutes: number): string {
    return new Date(Date.parse(T0) + minutes * 60_000).toISOString();
}

function job(overrides: Partial<DurableJobDefinition> = {}): DurableJobDefinition {
    return {
        jobId: 'data.freshness',
        workflowKind: 'freshness',
        schedule: { kind: 'interval', everyMinutes: 60, anchorAt: T0 },
        overlapPolicy: 'skip',
        misfirePolicy: 'run-once',
        retry: { maxAttempts: 3, baseDelayMs: 60_000, maxDelayMs: 600_000 },
        input: { maxAgeHours: 24 },
        ...overrides,
    };
}

interface FakeInterval {
    callback: () => void;
    ms: number;
    unrefCalls: number;
    cleared: boolean;
}

function harness(
    handlers: Partial<Record<AutomationWorkflowKind, AutomationHandler>>,
    startAt = at(-30),
): {
    automation: DurableAutomation;
    timer: AutomationTimer;
    intervals: FakeInterval[];
    setNow: (iso: string) => void;
    fire: () => void;
} {
    let nowIso = startAt;
    const automation = createDurableAutomation({
        store: createInMemoryDurableAutomationStore(),
        handlers,
        now: () => nowIso,
    });
    const intervals: FakeInterval[] = [];
    const timer = createAutomationTimer({
        automation,
        now: () => nowIso,
        setIntervalFn: (callback, ms) => {
            const entry: FakeInterval = {
                callback,
                ms,
                unrefCalls: 0,
                cleared: false,
            };
            intervals.push(entry);
            return {
                unref: (): void => {
                    entry.unrefCalls += 1;
                },
            };
        },
        clearIntervalFn: () => {
            const entry = intervals.at(-1);
            if (entry !== undefined) {
                entry.cleared = true;
            }
        },
    });
    return {
        automation,
        timer,
        intervals,
        setNow: (iso: string): void => {
            nowIso = iso;
        },
        fire: (): void => {
            intervals.at(-1)?.callback();
        },
    };
}

const ok: AutomationHandler = () => ({ status: 'ok', alert: false });

async function flush(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('WP30-17 timer cadence and lifecycle', () => {
    it('is exactly 3600s, first tick at start+1h, handle unrefed', async () => {
        expect(AUTOMATION_TIMER_INTERVAL_SECONDS).toBe(3_600);
        expect(AUTOMATION_TIMER_INTERVAL_MS).toBe(3_600_000);
        let calls = 0;
        const { automation, timer, intervals, setNow, fire } = harness({
            freshness: () => {
                calls += 1;
                return { status: 'fresh', alert: false };
            },
        });
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        const started = timer.start();
        expect(started.state).toBe('running');
        expect(started.intervalSeconds).toBe(3_600);
        expect(started.nextTickAt).toBe(at(30));
        expect(started.lastTickAt).toBeNull();
        expect(intervals).toHaveLength(1);
        expect(intervals[0]?.ms).toBe(3_600_000);
        expect(intervals[0]?.unrefCalls).toBe(1);
        expect(calls).toBe(0);

        // 59 minutes in (IST 00:59): no tick has fired yet.
        setNow(at(29));
        expect(timer.status().lastTickAt).toBeNull();
        expect(calls).toBe(0);

        setNow(at(30));
        fire();
        await flush();
        expect(calls).toBe(1);
        const status = timer.status();
        expect(status.lastTickAt).toBe(at(30));
        expect(status.nextTickAt).toBe(at(90));
        expect(status.lastTick?.executedRunIds).toHaveLength(1);
        expect(status.lastError).toBeNull();
        timer.stop();
        expect(timer.status().state).toBe('stopped');
        expect(timer.status().nextTickAt).toBeNull();
        expect(intervals[0]?.cleared).toBe(true);
    });

    it('refuses any cadence override', () => {
        const { automation } = harness({ freshness: ok });
        expect(() =>
            createAutomationTimer({
                automation,
                ...({ intervalMs: 60_000 } as Record<string, unknown>),
            }),
        ).toThrow(/fixed at 3600s/);
    });

    it('pause clears the interval, resume reschedules +1h and reports missed once per job', async () => {
        let calls = 0;
        const { automation, timer, intervals, setNow, fire } = harness({
            freshness: () => {
                calls += 1;
                return { status: 'fresh', alert: false };
            },
        });
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        timer.start();
        expect(() => timer.resume()).toThrow(/only a paused timer/);
        setNow(at(0));
        timer.pause();
        expect(timer.status().state).toBe('paused');
        expect(timer.status().pausedAt).toBe(at(0));
        expect(timer.status().nextTickAt).toBeNull();
        expect(intervals[0]?.cleared).toBe(true);
        expect(() => timer.start()).toThrow(/resume\(\)/);

        // Two hourly instants pass while paused; firing the stale
        // callback does nothing.
        setNow(at(120));
        fire();
        await flush();
        expect(calls).toBe(0);

        const resumed = timer.resume();
        expect(resumed.nextTickAt).toBe(at(180));
        expect(resumed.missedReports).toEqual([
            {
                jobId: 'data.freshness',
                templateId: 'data-freshness-check',
                dueSince: T0,
                reportedAt: at(120),
                context: 'timer-resume',
            },
        ]);
        // Next tick collapses the missed instants into one run
        // (job misfire policy), never a burst.
        setNow(at(180));
        fire();
        await flush();
        expect(calls).toBe(1);
        const runs = automation.listRuns('data.freshness');
        expect(runs).toHaveLength(1);
        expect(runs[0]?.missedCount).toBe(4);
        timer.stop();
    });

    it('reports missed-while-off at start, one entry per job, no start-up burst', async () => {
        let calls = 0;
        const { automation, timer, setNow, fire } = harness(
            {
                freshness: () => {
                    calls += 1;
                    return { status: 'fresh', alert: false };
                },
            },
            at(300),
        );
        // Job defined before the "server was off" period.
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        const started = timer.start();
        expect(started.missedReports).toHaveLength(1);
        expect(started.missedReports[0]).toMatchObject({
            jobId: 'data.freshness',
            dueSince: T0,
            reportedAt: at(300),
            context: 'timer-start',
        });
        expect(calls).toBe(0);
        setNow(at(360));
        fire();
        await flush();
        expect(calls).toBe(1);
        expect(automation.listRuns()).toHaveLength(1);
        timer.stop();
    });
});

describe('WP30-17 allowlist', () => {
    it('registry is exactly the five ruled templates with stated local outputs', () => {
        expect(AUTOMATION_TIMER_TEMPLATES.map((template) => template.id)).toEqual([
            'data-freshness-check',
            'snapshot-capture-prompt',
            'backup-verification',
            'reconciliation-report',
            'renewal-lookahead',
        ]);
        const snapshot = AUTOMATION_TIMER_TEMPLATES.find(
            (template) => template.id === 'snapshot-capture-prompt',
        );
        expect(snapshot?.mutationScope).toBe('local-prompt-record-only');
        expect(snapshot?.statedOutput).toMatch(/No snapshot is captured/);
        const backup = AUTOMATION_TIMER_TEMPLATES.find(
            (template) => template.id === 'backup-verification',
        );
        expect(backup?.statedOutput).toMatch(/never deleted, pruned or rotated/);
    });

    it('define-time: allowlisted kinds pass, others/external/missing-input refused', () => {
        const { automation } = harness({
            freshness: ok,
            snapshot: ok,
            'backup-verification': ok,
            'reconciliation-exceptions': ok,
            'renewal-lookahead': ok,
        });
        const definitions: DurableJobDefinition[] = [
            job(),
            job({ jobId: 'snapshot.prompt', workflowKind: 'snapshot' }),
            job({ jobId: 'backup.verify', workflowKind: 'backup-verification' }),
            job({
                jobId: 'recon.report',
                workflowKind: 'reconciliation-exceptions',
                input: { maxExceptions: 0 },
            }),
            job({
                jobId: 'renewal.lookahead',
                workflowKind: 'renewal-lookahead',
                input: { lookaheadWindowDays: 30 },
            }),
        ];
        for (const definition of definitions) {
            expect(defineAllowlistedTimerJob(automation, definition, { at: at(-30) }).status).toBe(
                'active',
            );
        }
        for (const kind of ['failed-import', 'risk-monitor', 'report'] as const) {
            expect(() =>
                defineAllowlistedTimerJob(
                    automation,
                    job({ jobId: `legacy.${kind}`, workflowKind: kind }),
                    { at: at(-30) },
                ),
            ).toThrow(/not on the WP30-17 timer allowlist/);
        }
        expect(() =>
            defineAllowlistedTimerJob(
                automation,
                job({ jobId: 'trade.execute', workflowKind: 'trade' as AutomationWorkflowKind }),
                { at: at(-30) },
            ),
        ).toThrow(/workflowKind must be one of/);
        expect(() =>
            defineAllowlistedTimerJob(
                automation,
                job({
                    jobId: 'freshness.external',
                    externalConsent: {
                        channel: 'email',
                        consentedBy: 'owner',
                        consentedAt: at(-60),
                    },
                }),
                { at: at(-30) },
            ),
        ).toThrow(/local-record only/);
        expect(() =>
            defineAllowlistedTimerJob(automation, job({ jobId: 'freshness.no-input', input: {} }), {
                at: at(-30),
            }),
        ).toThrow(/requires owner-entered input "maxAgeHours"/);
        expect(() =>
            defineAllowlistedTimerJob(
                automation,
                job({
                    jobId: 'renewal.no-window',
                    workflowKind: 'renewal-lookahead',
                    input: {},
                }),
                { at: at(-30) },
            ),
        ).toThrow(/"lookaheadWindowDays"/);
    });

    it('tick executes only eligible jobs; legacy jobs refused with reasons, manual tick unchanged', async () => {
        const calls: string[] = [];
        const counting =
            (kind: string): AutomationHandler =>
            () => {
                calls.push(kind);
                return { status: 'attention', alert: true };
            };
        const { automation, timer, setNow } = harness({
            freshness: counting('freshness'),
            'risk-monitor': counting('risk-monitor'),
            report: counting('report'),
        });
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        // Legacy/pre-existing jobs defined outside the allowlist helper.
        automation.defineJob(job({ jobId: 'risk.monitor', workflowKind: 'risk-monitor' }), {
            at: at(-30),
        });
        automation.defineJob(
            job({
                jobId: 'freshness.external',
                externalConsent: { channel: 'email', consentedBy: 'owner', consentedAt: at(-60) },
            }),
            { at: at(-30) },
        );
        automation.defineJob(job({ jobId: 'freshness.no-input', input: {} }), { at: at(-30) });
        automation.defineJob(job({ jobId: 'report.monthly', workflowKind: 'report' }), {
            at: at(-30),
        });
        automation.pauseJob('report.monthly', { at: at(-20) });

        setNow(T0);
        const summary = await timer.tickNow();
        expect(summary.eligibleJobIds).toEqual(['data.freshness']);
        expect(summary.executedRunIds).toHaveLength(1);
        expect(calls).toEqual(['freshness']);
        expect(automation.listRuns()).toHaveLength(1);
        expect(automation.listNotifications()).toEqual([]);
        const refused = new Map(summary.refusedJobs.map((entry) => [entry.jobId, entry.reasons]));
        expect(refused.get('risk.monitor')?.join(' ')).toMatch(/not on the WP30-17/);
        expect(refused.get('freshness.external')?.join(' ')).toMatch(/external-notification/);
        expect(refused.get('freshness.no-input')?.join(' ')).toMatch(/"maxAgeHours"/);
        // Paused jobs are owner state, not refusals.
        expect(refused.has('report.monthly')).toBe(false);
        expect(
            timerJobEligibility(automation.getJob('report.monthly') as never).reasons.join(' '),
        ).toMatch(/job is paused/);

        // Human-approved manual tick still runs the other active jobs.
        const manual = await automation.tick({ asOf: T0 });
        expect(manual.executedRunIds.length).toBeGreaterThanOrEqual(3);
        expect(calls).toContain('risk-monitor');
    });

    it('scoped tick leaves non-allowlisted queued retries and orphan recovery untouched', async () => {
        let riskCalls = 0;
        const { automation, timer, setNow } = harness({
            freshness: ok,
            'risk-monitor': () => {
                riskCalls += 1;
                throw new Error('synthetic risk failure');
            },
        });
        automation.defineJob(job({ jobId: 'risk.monitor', workflowKind: 'risk-monitor' }), {
            at: at(-30),
        });
        setNow(T0);
        await automation.tick({ asOf: T0 });
        expect(riskCalls).toBe(1);
        const queued = automation.listRuns('risk.monitor')[0];
        expect(queued?.status).toBe('queued');

        setNow(at(120));
        const summary = await timer.tickNow();
        expect(summary.executedRunIds).toEqual([]);
        expect(riskCalls).toBe(1);
        expect(automation.getRun(queued?.runId as string)?.status).toBe('queued');

        await expect(automation.tick({ asOf: at(120), onlyJobIds: ['no.such'] })).rejects.toThrow(
            /Unknown job/,
        );
        const empty = await automation.tick({ asOf: at(120), onlyJobIds: [] });
        expect(empty.executedRunIds).toEqual([]);
        expect(riskCalls).toBe(1);
    });
});

describe('WP30-17 serialisation (17-0) with the timer', () => {
    function deferred(): { handler: AutomationHandler; release: () => void; calls: () => number } {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let calls = 0;
        return {
            handler: async (): Promise<{ status: string; alert: boolean }> => {
                calls += 1;
                await gate;
                return { status: 'fresh', alert: false };
            },
            release,
            calls: () => calls,
        };
    }

    it('interval firing during a tick is skipped and recorded, job runs exactly once', async () => {
        const gate = deferred();
        const { automation, timer, setNow, fire } = harness({ freshness: gate.handler });
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        timer.start();
        setNow(at(30));
        fire();
        await flush();
        expect(gate.calls()).toBe(1);
        expect(timer.status().tickInFlight).toBe(true);
        setNow(at(90));
        fire();
        await flush();
        expect(gate.calls()).toBe(1);
        expect(timer.status().overlapSkips).toBe(1);
        expect(timer.status().lastOverlapAt).toBe(at(90));
        await expect(timer.tickNow()).rejects.toThrow(/already in progress/);
        gate.release();
        await flush();
        expect(timer.status().tickInFlight).toBe(false);
        expect(automation.listRuns('data.freshness')).toHaveLength(1);
        expect(automation.listRuns('data.freshness')[0]?.status).toBe('succeeded');
        timer.stop();
    });

    it('manual tick racing a timer tick conflicts; exactly one execution', async () => {
        const gate = deferred();
        const { automation, timer, setNow } = harness({ freshness: gate.handler });
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        setNow(T0);
        const pending = timer.tickNow();
        await flush();
        await expect(automation.tick({ asOf: T0 })).rejects.toMatchObject({
            code: 'job-conflict',
        });
        await expect(automation.runNow('data.freshness', { at: T0 })).rejects.toMatchObject({
            code: 'job-conflict',
        });
        gate.release();
        const summary = await pending;
        expect(summary.executedRunIds).toHaveLength(1);
        expect(gate.calls()).toBe(1);
        const audit = automation.auditLog();
        expect(audit.filter((entry) => entry.action === 'run.succeeded')).toHaveLength(1);
        expect(automation.listDeadLetter()).toEqual([]);
    });

    it('timer tick racing a manual tick records the conflict and keeps running', async () => {
        const gate = deferred();
        let calls = 0;
        const { automation, timer, setNow, fire } = harness({
            freshness: async () => {
                calls += 1;
                if (calls === 1) {
                    await gate.handler({
                        jobId: 'data.freshness',
                        runId: 'manual',
                        workflowKind: 'freshness',
                        scheduledFor: T0,
                        attempt: 1,
                        input: {},
                        asOf: T0,
                    });
                }
                return { status: 'fresh', alert: false };
            },
        });
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        timer.start();
        setNow(T0);
        const manual = automation.tick({ asOf: T0 });
        await flush();
        setNow(at(30));
        fire();
        await flush();
        expect(timer.status().state).toBe('running');
        expect(timer.status().lastError).toMatch(/already in progress/);
        gate.release();
        await manual;
        await flush();
        setNow(at(90));
        fire();
        await flush();
        expect(calls).toBe(2);
        expect(timer.status().lastError).toBeNull();
        timer.stop();
    });
});

describe('renewal-lookahead evaluator', () => {
    it('counts overdue and due-within-window at IST calendar boundaries', () => {
        const outcome = evaluateRenewalLookahead(
            {
                asOfDate: '2027-01-01',
                windowDays: 30,
                events: [
                    { date: '2027-01-31', label: 'Boundary renewal', kind: 'renewal' },
                    { date: '2026-12-31', label: 'Overdue premium', kind: 'premium' },
                    { date: '2027-02-01', label: 'Outside window', kind: 'renewal' },
                    { date: '2027-01-01', label: 'Due today', kind: 'premium' },
                ],
            },
            T0,
        );
        expect(outcome).toMatchObject({
            workflow: 'renewal-lookahead',
            status: 'overdue',
            alert: true,
            windowEndDate: '2027-01-31',
            overdueCount: 1,
            dueWithinWindowCount: 2,
            nextDueDate: '2027-01-01',
            nextDueLabel: 'Due today',
        });
        const none = evaluateRenewalLookahead(
            { asOfDate: '2027-01-01', windowDays: 7, events: [] },
            T0,
        );
        expect(none).toMatchObject({ status: 'none-due', alert: false, nextDueDate: null });
    });

    it('refuses unreal dates and non-owner window values; missing provider is attention', async () => {
        expect(() =>
            evaluateRenewalLookahead({ asOfDate: '2027-02-30', windowDays: 30, events: [] }, T0),
        ).toThrow(/real calendar date/);
        expect(() =>
            evaluateRenewalLookahead({ asOfDate: '2027-01-01', windowDays: 0, events: [] }, T0),
        ).toThrow(/windowDays/);
        const handlers = createBuiltinAutomationHandlers({});
        const outcome = await handlers['renewal-lookahead']({
            jobId: 'renewal.lookahead',
            runId: 'r',
            workflowKind: 'renewal-lookahead',
            scheduledFor: T0,
            attempt: 1,
            input: { lookaheadWindowDays: 30 },
            asOf: T0,
        });
        expect(outcome['status']).toBe('evidence-missing');
        expect(outcome['alert']).toBe(true);
    });

    it('timer runs a renewal job through the builtin provider handler', async () => {
        const handlers = createBuiltinAutomationHandlers({
            'renewal-lookahead': (context) => ({
                asOfDate: '2027-01-01',
                windowDays: Number(context.input['lookaheadWindowDays']),
                events: [{ date: '2027-01-15', label: 'Policy renewal', kind: 'renewal' }],
            }),
        });
        const { automation, timer, setNow } = harness(handlers);
        defineAllowlistedTimerJob(
            automation,
            job({
                jobId: 'renewal.lookahead',
                workflowKind: 'renewal-lookahead',
                input: { lookaheadWindowDays: 30 },
            }),
            { at: at(-30) },
        );
        setNow(T0);
        const summary = await timer.tickNow();
        expect(summary.executedRunIds).toHaveLength(1);
        const run = automation.listRuns('renewal.lookahead')[0];
        expect(run?.status).toBe('succeeded');
        expect(run?.output).toMatchObject({
            status: 'renewals-due',
            dueWithinWindowCount: 1,
            nextDueLabel: 'Policy renewal',
        });
    });
});

describe('WP30-17 timer failure isolation (independent review)', () => {
    it('a broken host clock at fire time is recorded, never thrown into the host', () => {
        const automation = createDurableAutomation({
            store: createInMemoryDurableAutomationStore(),
            handlers: { freshness: ok },
            now: () => at(-30),
        });
        let clockBroken = false;
        let callback: (() => void) | null = null;
        const timer = createAutomationTimer({
            automation,
            now: () => (clockBroken ? 'not-a-timestamp' : at(-30)),
            setIntervalFn: (fn) => {
                callback = fn;
                return { unref: (): void => undefined };
            },
            clearIntervalFn: () => undefined,
            onError: () => {
                throw new Error('host callback fault');
            },
        });
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        timer.start();
        clockBroken = true;
        expect(() => callback?.()).not.toThrow();
        const status = timer.status();
        expect(status.state).toBe('running');
        expect(status.lastError).toMatch(/canonical UTC timestamp/);
        // Boundary advanced by exactly one hour from the scheduled tick.
        expect(status.nextTickAt).toBe(at(90));
        timer.stop();
    });

    it('a scheduling throw leaves the timer stopped, so a later start can succeed', () => {
        const automation = createDurableAutomation({
            store: createInMemoryDurableAutomationStore(),
            handlers: { freshness: ok },
            now: () => at(-30),
        });
        let attempts = 0;
        const timer = createAutomationTimer({
            automation,
            now: () => at(-30),
            setIntervalFn: () => {
                attempts += 1;
                if (attempts === 1) {
                    throw new Error('host timer unavailable');
                }
                return { unref: (): void => undefined };
            },
            clearIntervalFn: () => undefined,
        });
        expect(() => timer.start()).toThrow(/host timer unavailable/);
        expect(timer.status().state).toBe('stopped');
        expect(timer.status().nextTickAt).toBeNull();
        expect(timer.start().state).toBe('running');
        timer.stop();
    });

    it('renewal evaluator refuses null/non-object events with a named error, not a TypeError', () => {
        expect(() =>
            evaluateRenewalLookahead(
                {
                    asOfDate: '2027-01-01',
                    windowDays: 30,
                    events: [null] as never,
                },
                T0,
            ),
        ).toThrow(/events\[0\] must be an object/);
    });
});

describe('WP30-17B prep re-verification (timer still unwired)', () => {
    function timerOver(
        automation: DurableAutomation,
        nowRef: { iso: string },
    ): { timer: AutomationTimer; intervals: FakeInterval[]; fire: () => void } {
        const intervals: FakeInterval[] = [];
        const timer = createAutomationTimer({
            automation,
            now: () => nowRef.iso,
            setIntervalFn: (callback, ms) => {
                const entry: FakeInterval = { callback, ms, unrefCalls: 0, cleared: false };
                intervals.push(entry);
                return {
                    unref: (): void => {
                        entry.unrefCalls += 1;
                    },
                };
            },
            clearIntervalFn: () => {
                const entry = intervals.at(-1);
                if (entry !== undefined) {
                    entry.cleared = true;
                }
            },
        });
        return { timer, intervals, fire: (): void => intervals.at(-1)?.callback() };
    }

    it('pause persists across restart and stop, is audited, and start schedules nothing until resume', async () => {
        const store = createInMemoryDurableAutomationStore();
        const nowRef = { iso: at(-30) };
        let calls = 0;
        const handlers = {
            freshness: (): { status: string; alert: boolean } => {
                calls += 1;
                return { status: 'fresh', alert: false };
            },
        };
        const first = createDurableAutomation({ store, handlers, now: () => nowRef.iso });
        defineAllowlistedTimerJob(first, job(), { at: at(-30) });
        first.pauseJob('data.freshness', { at: at(-20) });
        first.resumeJob('data.freshness', { at: at(-10) });
        const firstTimer = timerOver(first, nowRef);
        firstTimer.timer.start();
        nowRef.iso = at(0);
        firstTimer.timer.pause();
        expect(first.timerPausedAt()).toBe(at(0));
        // Host shutdown is not an owner resume.
        expect(firstTimer.timer.stop().state).toBe('paused');
        expect(first.timerPausedAt()).toBe(at(0));

        // Restart: new automation + timer over the same store.
        nowRef.iso = at(300);
        const restarted = createDurableAutomation({ store, handlers, now: () => nowRef.iso });
        const restartedTimer = timerOver(restarted, nowRef);
        expect(restartedTimer.timer.status()).toMatchObject({
            state: 'paused',
            pausedAt: at(0),
            nextTickAt: null,
        });
        // Host start under a restored pause: no interval, no burst.
        expect(restartedTimer.timer.start().state).toBe('paused');
        expect(restartedTimer.intervals).toHaveLength(0);
        expect(calls).toBe(0);

        const resumed = restartedTimer.timer.resume();
        expect(restarted.timerPausedAt()).toBeNull();
        expect(resumed.nextTickAt).toBe(at(360));
        expect(resumed.missedReports).toHaveLength(1);
        expect(resumed.missedReports[0]).toMatchObject({
            jobId: 'data.freshness',
            context: 'timer-resume',
        });
        const actions = restarted.auditLog().map((entry) => entry.action);
        expect(actions.filter((action) => action === 'timer.paused')).toHaveLength(1);
        expect(actions.filter((action) => action === 'timer.resumed')).toHaveLength(1);
        nowRef.iso = at(360);
        restartedTimer.fire();
        await flush();
        expect(calls).toBe(1);
        expect(restarted.listRuns()).toHaveLength(1);
        restartedTimer.timer.stop();
    });

    it('job pause persists across restart and the timer never auto-runs a paused job', async () => {
        const store = createInMemoryDurableAutomationStore();
        const nowRef = { iso: at(-30) };
        let calls = 0;
        const handlers = {
            freshness: (): { status: string; alert: boolean } => {
                calls += 1;
                return { status: 'fresh', alert: false };
            },
        };
        const first = createDurableAutomation({ store, handlers, now: () => nowRef.iso });
        defineAllowlistedTimerJob(first, job(), { at: at(-30) });
        first.pauseJob('data.freshness', { at: at(-20) });
        nowRef.iso = at(120);
        const restarted = createDurableAutomation({ store, handlers, now: () => nowRef.iso });
        expect(restarted.getJob('data.freshness')?.status).toBe('paused');
        const { timer } = timerOver(restarted, nowRef);
        const summary = await timer.tickNow();
        expect(summary.eligibleJobIds).toEqual([]);
        expect(calls).toBe(0);
        expect(restarted.listRuns()).toEqual([]);
    });

    it('backup/restore of the store file carries job, run, dead-letter, audit and both pauses', async () => {
        const directory = mkdtempSync(join(tmpdir(), 'pfo-17b-backup-'));
        const livePath = join(directory, 'durable-automation.json');
        const backupPath = join(directory, 'backup.json');
        const restoredPath = join(directory, 'restored.json');
        const nowRef = { iso: at(-30) };
        const handlers = {
            freshness: ok,
            snapshot: (): never => {
                throw new NonRetryableAutomationError('synthetic snapshot failure');
            },
        };
        const automation = createDurableAutomation({
            store: createJsonFileDurableAutomationStore(livePath),
            handlers,
            now: () => nowRef.iso,
        });
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        defineAllowlistedTimerJob(
            automation,
            job({ jobId: 'snapshot.prompt', workflowKind: 'snapshot' }),
            { at: at(-30) },
        );
        defineAllowlistedTimerJob(
            automation,
            job({
                jobId: 'renewal.lookahead',
                workflowKind: 'renewal-lookahead',
                input: { lookaheadWindowDays: 30 },
            }),
            { at: at(-30) },
        );
        automation.pauseJob('renewal.lookahead', { at: at(-20) });
        const { timer } = timerOver(automation, nowRef);
        nowRef.iso = T0;
        await timer.tickNow();
        expect(automation.listRuns('data.freshness')).toMatchObject([{ status: 'succeeded' }]);
        expect(automation.listDeadLetter()).toHaveLength(1);
        timer.start();
        nowRef.iso = at(10);
        timer.pause();
        const jobsBefore = automation.listJobs();
        const runsBefore = automation.listRuns();
        const auditBefore = automation.auditLog();

        // Side-store backup is a verified file copy; restore is the
        // same bytes at the live path while the server is stopped.
        copyFileSync(livePath, backupPath);
        copyFileSync(backupPath, restoredPath);
        nowRef.iso = at(600);
        const restored = createDurableAutomation({
            store: createJsonFileDurableAutomationStore(restoredPath),
            handlers,
            now: () => nowRef.iso,
        });
        expect(restored.listJobs()).toEqual(jobsBefore);
        expect(restored.listRuns()).toEqual(runsBefore);
        expect(restored.auditLog()).toEqual(auditBefore);
        expect(restored.listDeadLetter()).toHaveLength(1);
        expect(restored.getJob('renewal.lookahead')?.status).toBe('paused');
        expect(restored.timerPausedAt()).toBe(at(10));
        expect(restored.auditLog().map((entry) => entry.seq)).toEqual(
            auditBefore.map((_, index) => index + 1),
        );
        const restoredTimer = timerOver(restored, nowRef);
        expect(restoredTimer.timer.start().state).toBe('paused');
        expect(restoredTimer.intervals).toHaveLength(0);
    });

    it('legacy state without timerPause loads unpaused; malformed timerPause is corruption, never unpause', () => {
        const legacy = { version: 1, jobs: [], runs: [], audit: [], notifications: [] };
        expect(validateDurableAutomationState(legacy).timerPause).toBeUndefined();
        for (const timerPause of [
            'paused',
            { pausedAt: 'not-a-timestamp', actor: 'owner' },
            { pausedAt: T0, actor: '  ' },
            { actor: 'owner' },
        ]) {
            expect(() => validateDurableAutomationState({ ...legacy, timerPause })).toThrow(
                expect.objectContaining({ code: 'store-corrupt' }) as Error,
            );
        }
        const valid = validateDurableAutomationState({
            ...legacy,
            timerPause: { pausedAt: T0, actor: 'owner' },
        });
        expect(valid.timerPause).toEqual({ pausedAt: T0, actor: 'owner' });
    });

    it('dead-letter and audit stay exactly-once when overlapping dispatch races a failing tick', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let calls = 0;
        const { automation, timer, setNow } = harness({
            freshness: async () => {
                calls += 1;
                await gate;
                throw new NonRetryableAutomationError('synthetic terminal failure');
            },
        });
        defineAllowlistedTimerJob(
            automation,
            job({ retry: { maxAttempts: 1, baseDelayMs: 1000, maxDelayMs: 1000 } }),
            { at: at(-30) },
        );
        setNow(T0);
        const pending = timer.tickNow();
        await flush();
        await expect(automation.tick({ asOf: T0 })).rejects.toMatchObject({ code: 'job-conflict' });
        await expect(automation.runNow('data.freshness', { at: T0 })).rejects.toMatchObject({
            code: 'job-conflict',
        });
        await expect(timer.tickNow()).rejects.toThrow(/already in progress/);
        release();
        const summary = await pending;
        expect(calls).toBe(1);
        expect(summary.executedRunIds).toHaveLength(1);
        expect(automation.listRuns()).toMatchObject([{ status: 'dead-letter' }]);
        expect(automation.listDeadLetter()).toHaveLength(1);
        const runActions = automation
            .auditLog()
            .filter((entry) => entry.runId === summary.executedRunIds[0])
            .map((entry) => entry.action);
        expect(runActions).toEqual(['run.created', 'run.attempt-started', 'run.dead-lettered']);
        expect(automation.auditLog().map((entry) => entry.seq)).toEqual(
            automation.auditLog().map((_, index) => index + 1),
        );
        expect(automation.listNotifications()).toEqual([]);
    });

    it('cancel during a timer tick is terminal and the next due tick re-runs exactly once', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let calls = 0;
        const { automation, timer, setNow } = harness({
            freshness: async () => {
                calls += 1;
                if (calls === 1) {
                    await gate;
                }
                return { status: 'fresh', alert: false };
            },
        });
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        setNow(T0);
        const pending = timer.tickNow();
        await flush();
        const cancelledId = automation.listRuns()[0]?.runId as string;
        automation.cancelRun(cancelledId, 'operator cancelled during timer tick', { at: at(1) });
        release();
        await pending;
        expect(automation.getRun(cancelledId)?.status).toBe('cancelled');
        expect(calls).toBe(1);

        setNow(at(60));
        const second = await timer.tickNow();
        expect(second.executedRunIds).toHaveLength(1);
        expect(second.executedRunIds[0]).not.toBe(cancelledId);
        expect(calls).toBe(2);
        expect(automation.listRuns().map((run) => run.status)).toEqual(['cancelled', 'succeeded']);
        expect(automation.listDeadLetter()).toEqual([]);
        const actions = automation.auditLog().map((entry) => entry.action);
        expect(actions.filter((action) => action === 'run.cancelled')).toHaveLength(1);
        expect(actions.filter((action) => action === 'run.succeeded')).toHaveLength(1);
    });

    it('closed enum: five ruled templates, complement is exactly the three non-allowlisted kinds, cadence fixed', () => {
        expect(AUTOMATION_WORKFLOW_KINDS).toHaveLength(8);
        const templateKinds = AUTOMATION_TIMER_TEMPLATES.map((template) => template.workflowKind);
        expect(new Set(templateKinds).size).toBe(5);
        expect(
            AUTOMATION_WORKFLOW_KINDS.filter((kind) => !templateKinds.includes(kind)).sort(),
        ).toEqual(['failed-import', 'report', 'risk-monitor']);
        expect(AUTOMATION_TIMER_INTERVAL_SECONDS).toBe(3_600);
        const { automation, timer } = harness({ freshness: ok });
        expect(timer.status().templates).toEqual([
            'data-freshness-check',
            'snapshot-capture-prompt',
            'backup-verification',
            'reconciliation-report',
            'renewal-lookahead',
        ]);
        for (const key of ['intervalMs', 'intervalSeconds', 'cadenceMs', 'everyMs']) {
            expect(() =>
                createAutomationTimer({
                    automation,
                    ...({ [key]: 60_000 } as Record<string, unknown>),
                }),
            ).toThrow(/fixed at 3600s/);
        }
        // No template depends on a label-only approval: the registry
        // carries no approval field and every mutation scope is a
        // local record. §9.5 snapshot prompt-only is the fail-closed
        // recommended default, not a decided auto-capture.
        for (const template of AUTOMATION_TIMER_TEMPLATES) {
            expect(Object.keys(template).sort()).toEqual([
                'id',
                'mutationScope',
                'requiredInputs',
                'statedOutput',
                'workflowKind',
            ]);
            expect(['local-report-record-only', 'local-prompt-record-only']).toContain(
                template.mutationScope,
            );
        }
    });

    it('allowlist refuses invalid owner inputs at create and at tick; an approval label satisfies nothing', () => {
        const { automation } = harness({ freshness: ok });
        const invalid: DurableJobDefinition[] = [
            job({ jobId: 'bad.zero', input: { maxAgeHours: 0 } }),
            job({ jobId: 'bad.negative', input: { maxAgeHours: -1 } }),
            job({ jobId: 'bad.string', input: { maxAgeHours: '24' } }),
            job({
                jobId: 'bad.approval-label',
                input: { approved: true, approvalLabel: 'owner approved' },
            }),
            job({
                jobId: 'bad.recon',
                workflowKind: 'reconciliation-exceptions',
                input: { maxExceptions: -1 },
            }),
            job({
                jobId: 'bad.recon-fraction',
                workflowKind: 'reconciliation-exceptions',
                input: { maxExceptions: 1.5 },
            }),
            job({
                jobId: 'bad.renewal-zero',
                workflowKind: 'renewal-lookahead',
                input: { lookaheadWindowDays: 0 },
            }),
            job({
                jobId: 'bad.renewal-over',
                workflowKind: 'renewal-lookahead',
                input: { lookaheadWindowDays: 3_661 },
            }),
            job({
                jobId: 'bad.renewal-fraction',
                workflowKind: 'renewal-lookahead',
                input: { lookaheadWindowDays: 1.5 },
            }),
        ];
        for (const definition of invalid) {
            expect(() =>
                defineAllowlistedTimerJob(automation, definition, { at: at(-30) }),
            ).toThrow(/requires owner-entered input/);
            expect(automation.getJob(definition.jobId)).toBeUndefined();
        }
        // Tick-time eligibility re-checks the same table for legacy
        // jobs, including non-finite values a payload cannot carry.
        const fabricated = (input: Record<string, unknown>): DurableJob =>
            ({
                definition: { ...job(), input },
                status: 'active',
                createdAt: at(-30),
                updatedAt: at(-30),
                lastScheduledFor: null,
                nextRunAt: T0,
            }) as DurableJob;
        for (const input of [
            { maxAgeHours: Number.NaN },
            { maxAgeHours: Number.POSITIVE_INFINITY },
            { maxAgeHours: 0 },
            { approved: true },
            {},
        ]) {
            const eligibility = timerJobEligibility(fabricated(input));
            expect(eligibility.eligible).toBe(false);
            expect(eligibility.reasons.join(' ')).toMatch(/"maxAgeHours"/);
        }
        expect(timerJobEligibility(fabricated({ maxAgeHours: 24 })).eligible).toBe(true);
    });

    it('legacy non-allowlisted job due for many periods is refused, not missed-reported, never auto-run', async () => {
        let freshnessCalls = 0;
        let riskCalls = 0;
        const { automation, timer, setNow, fire } = harness(
            {
                freshness: () => {
                    freshnessCalls += 1;
                    return { status: 'fresh', alert: false };
                },
                'risk-monitor': () => {
                    riskCalls += 1;
                    return { status: 'attention', alert: true };
                },
            },
            at(600),
        );
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        automation.defineJob(job({ jobId: 'risk.monitor', workflowKind: 'risk-monitor' }), {
            at: at(-30),
        });
        const started = timer.start();
        expect(started.missedReports).toHaveLength(1);
        expect(started.missedReports[0]?.jobId).toBe('data.freshness');
        expect(started.refusedJobs.map((entry) => entry.jobId)).toEqual(['risk.monitor']);
        setNow(at(660));
        fire();
        await flush();
        expect(freshnessCalls).toBe(1);
        expect(riskCalls).toBe(0);
        expect(automation.listRuns('risk.monitor')).toEqual([]);
        timer.stop();
    });

    it('missed derivation: many elapsed periods produce one entry and one run per job, no burst', async () => {
        const calls: string[] = [];
        const counting =
            (kind: string): AutomationHandler =>
            () => {
                calls.push(kind);
                return { status: 'fresh', alert: false };
            };
        const { automation, timer, setNow, fire } = harness(
            { freshness: counting('freshness'), snapshot: counting('snapshot') },
            at(600),
        );
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        defineAllowlistedTimerJob(
            automation,
            job({ jobId: 'snapshot.prompt', workflowKind: 'snapshot' }),
            { at: at(-30) },
        );
        const started = timer.start();
        expect(started.missedReports).toHaveLength(2);
        expect(new Set(started.missedReports.map((entry) => entry.jobId)).size).toBe(2);
        expect(calls).toEqual([]);
        setNow(at(660));
        fire();
        await flush();
        expect(calls.sort()).toEqual(['freshness', 'snapshot']);
        expect(automation.listRuns()).toHaveLength(2);
        for (const run of automation.listRuns()) {
            expect(run.missedCount).toBeGreaterThan(1);
        }
        timer.stop();
    });

    it('renewal lookahead reads the register read-only (frozen input, no mutation, no notification)', async () => {
        const register = Object.freeze([
            Object.freeze({ date: '2027-01-15', label: 'Policy renewal', kind: 'renewal' }),
            Object.freeze({ date: '2026-12-20', label: 'Overdue premium', kind: 'premium' }),
        ]);
        const before = structuredClone(register);
        const handlers = createBuiltinAutomationHandlers({
            'renewal-lookahead': (context) => ({
                asOfDate: '2027-01-01',
                windowDays: Number(context.input['lookaheadWindowDays']),
                events: register,
            }),
        });
        const { automation, timer, setNow } = harness(handlers);
        defineAllowlistedTimerJob(
            automation,
            job({
                jobId: 'renewal.lookahead',
                workflowKind: 'renewal-lookahead',
                input: { lookaheadWindowDays: 30 },
            }),
            { at: at(-30) },
        );
        setNow(T0);
        const summary = await timer.tickNow();
        expect(summary.executedRunIds).toHaveLength(1);
        expect(register).toEqual(before);
        expect(automation.listNotifications()).toEqual([]);
        expect(automation.listRuns('renewal.lookahead')[0]?.output).toMatchObject({
            status: 'overdue',
            overdueCount: 1,
            dueWithinWindowCount: 1,
        });
    });

    it('injectable clock fails closed at start and pause; missing automation is a named refusal', () => {
        const automation = createDurableAutomation({
            store: createInMemoryDurableAutomationStore(),
            handlers: { freshness: ok },
            now: () => at(-30),
        });
        let clock = 'not-a-timestamp';
        let intervals = 0;
        const timer = createAutomationTimer({
            automation,
            now: () => clock,
            setIntervalFn: () => {
                intervals += 1;
                return { unref: (): void => undefined };
            },
            clearIntervalFn: () => undefined,
        });
        expect(() => timer.start()).toThrow(/canonical UTC timestamp/);
        expect(timer.status().state).toBe('stopped');
        expect(intervals).toBe(0);
        // Non-canonical offset form is refused, not reinterpreted.
        clock = '2027-01-01T00:00:00+05:30';
        expect(() => timer.start()).toThrow(/canonical UTC timestamp/);
        clock = at(-30);
        timer.start();
        clock = 'broken-again';
        expect(() => timer.pause()).toThrow(/canonical UTC timestamp/);
        expect(timer.status().state).toBe('running');
        expect(automation.timerPausedAt()).toBeNull();
        clock = at(0);
        timer.stop();

        expect(() => createAutomationTimer({} as never)).toThrow(
            expect.objectContaining({ code: 'invalid-definition' }) as Error,
        );
        expect(() => createAutomationTimer({ automation: null } as never)).toThrow(
            expect.objectContaining({ code: 'invalid-definition' }) as Error,
        );
    });

    it('pause during an in-flight tick does not cancel it; resume reports missed once, then one run', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let calls = 0;
        const { automation, timer, setNow, fire } = harness({
            freshness: async () => {
                calls += 1;
                if (calls === 1) {
                    await gate;
                }
                return { status: 'fresh', alert: false };
            },
        });
        defineAllowlistedTimerJob(automation, job(), { at: at(-30) });
        timer.start();
        setNow(at(30));
        fire();
        await flush();
        expect(timer.status().tickInFlight).toBe(true);
        timer.pause();
        expect(automation.timerPausedAt()).toBe(at(30));
        release();
        await flush();
        expect(calls).toBe(1);
        expect(automation.listRuns()).toMatchObject([{ status: 'succeeded' }]);
        // Stale interval callback while paused does nothing.
        setNow(at(120));
        fire();
        await flush();
        expect(calls).toBe(1);
        const resumed = timer.resume();
        expect(resumed.missedReports).toHaveLength(1);
        expect(resumed.missedReports[0]).toMatchObject({
            dueSince: at(60),
            context: 'timer-resume',
        });
        setNow(at(180));
        fire();
        await flush();
        expect(calls).toBe(2);
        expect(automation.listRuns()).toHaveLength(2);
        timer.stop();
    });

    it('start respects a pause persisted after timer construction', () => {
        const nowRef = { iso: at(-30) };
        const automation = createDurableAutomation({
            store: createInMemoryDurableAutomationStore(),
            handlers: { freshness: ok },
            now: () => nowRef.iso,
        });
        const { timer, intervals } = timerOver(automation, nowRef);
        expect(timer.status().state).toBe('stopped');
        automation.setTimerPaused(at(-10), { actor: 'owner', at: at(-10) });
        // Idempotent: a second pause keeps the original instant and
        // adds no second audit entry.
        expect(automation.setTimerPaused(at(0), { actor: 'owner', at: at(0) })).toBe(at(-10));
        expect(
            automation.auditLog().filter((entry) => entry.action === 'timer.paused'),
        ).toHaveLength(1);
        expect(timer.start()).toMatchObject({ state: 'paused', pausedAt: at(-10) });
        expect(intervals).toHaveLength(0);
        nowRef.iso = at(60);
        expect(timer.resume().state).toBe('running');
        expect(intervals).toHaveLength(1);
        timer.stop();
        expect(timer.status().state).toBe('stopped');
    });
});
