import { describe, expect, it } from 'vitest';

import {
    createBuiltinAutomationHandlers,
    createDurableAutomation,
    createInMemoryDurableAutomationStore,
    evaluateRenewalLookahead,
    type AutomationHandler,
    type AutomationWorkflowKind,
    type DurableAutomation,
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
