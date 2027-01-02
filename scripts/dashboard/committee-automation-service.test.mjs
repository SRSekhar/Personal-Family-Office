import { join as fixtureJoin } from 'node:path';
import { tmpdir as fixtureTmpdir } from 'node:os';
/* global fetch */
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
    createPayloadObservationProviders,
    istCalendarDate,
    resolveAutomationStorePath,
    resolveCommitteeStorePath,
} from './committee-automation-service.mjs';
import { createDashboardServer } from './serve.mjs';

// Fixed "now" (09:00 IST) so runs are deterministic in any zone.
const NOW = '2026-12-28T03:30:00.000Z';
const UPDATED_AT = '2026-12-28T02:30:00.000Z'; // 08:00 IST, 1h before now

function payload() {
    return {
        schemaVersion: 16,
        currency: 'INR',
        records: [{ name: 'Savings', category: 'cash', type: 'asset', value: 1000 }],
        ledgerReconciliationHistory: [{
            entryId: 'rec-1', generatedAt: UPDATED_AT, asOf: '2026-12-27',
            status: 'differences-found', findingCount: 2,
        }],
        investmentLedgerImportSessions: [{
            sessionId: 'imp-1', createdAt: UPDATED_AT,
            outcomeReports: [{ committedAt: UPDATED_AT }],
        }],
    };
}

function brief() {
    return {
        subject: { instrumentId: 'example-ltd', label: 'Example Ltd' },
        question: 'Should the family add to Example Ltd?',
        asOf: NOW,
        evidence: [{
            id: 'ev-1', kind: 'fact', label: 'Audited results',
            sourceRef: 'annual-report', asOf: '2026-12-01T00:00:00.000Z',
        }],
        assumptions: [],
    };
}

const temporaryDirectories = [];
const servers = [];

async function startServer(options = {}, existingDirectory = null) {
    const directory = existingDirectory
        ?? await mkdtemp(join(tmpdir(), 'pfo-committee-test-'));
    if (!existingDirectory) temporaryDirectories.push(directory);
    const root = join(directory, 'public');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'index.html'), '<!doctype html><title>Local PFO</title>', 'utf8');
    const server = createDashboardServer(root, options);
    servers.push(server);
    server.listen(0, '127.0.0.1');
    if (!server.listening) await once(server, 'listening');
    return { origin: `http://127.0.0.1:${server.address().port}`, directory, server };
}

function configured(directory, extra = {}) {
    return {
        workforceStorePath: join(directory, 'workforce-runtime.json'),
        committeeStorePath: join(directory, 'investment-committee.json'),
        automationStorePath: join(directory, 'durable-automation.json'),
        workforcePayloadProvider: () => ({ payload: payload(), updatedAt: UPDATED_AT }),
        workforceNow: () => NOW,
        ...extra,
    };
}

function postJson(origin, path, body, headers = {}) {
    return fetch(`${origin}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
    });
}

afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
    })));
    await Promise.all(temporaryDirectories.splice(0).map((directory) =>
        rm(directory, { recursive: true, force: true })));
});

describe('committee/automation store paths and providers', () => {
    it('resolves beside the database and fails closed on relative overrides', () => {
        expect(resolveCommitteeStorePath({}, fixtureJoin(fixtureTmpdir(), 'pfo', 'pfo-os.sqlite')))
            .toBe(fixtureJoin(fixtureTmpdir(), 'pfo', 'investment-committee.json'));
        expect(resolveAutomationStorePath({}, fixtureJoin(fixtureTmpdir(), 'pfo', 'pfo-os.sqlite')))
            .toBe(fixtureJoin(fixtureTmpdir(), 'pfo', 'durable-automation.json'));
        expect(() => resolveCommitteeStorePath({ PFO_COMMITTEE_STORE_PATH: 'rel.json' }, null))
            .toThrow(/must be an absolute path/);
        expect(() => resolveAutomationStorePath({ PFO_AUTOMATION_STORE_PATH: 'rel.json' }, null))
            .toThrow(/must be an absolute path/);
    });

    it('providers use the saved payload and never invent thresholds or evidence', () => {
        const providers = createPayloadObservationProviders(
            () => ({ payload: payload(), updatedAt: UPDATED_AT }));
        const ctx = (input) => ({ input, asOf: NOW });
        expect(providers.freshness(ctx({ maxAgeHours: 24 })))
            .toEqual({ subject: 'workspace-payload', observedAt: UPDATED_AT, maxAgeHours: 24 });
        expect(providers.freshness(ctx({}))).toBeNull();
        expect(providers.snapshot(ctx({ maxAgeHours: 24 })).checksumVerified).toBeNull();
        expect(providers['failed-import'](ctx({})))
            .toEqual({ importId: 'imp-1', status: 'succeeded', failedRowCount: null });
        expect(providers['reconciliation-exceptions'](ctx({ maxExceptions: 0 })))
            .toEqual({ exceptionCount: 2, maxExceptions: 0, oldestExceptionAt: null, maxAgeHours: null });
        expect(providers['reconciliation-exceptions'](ctx({}))).toBeNull();
        expect(providers.report(ctx({ sectionsRequired: 'records,goals' })))
            .toEqual({
                periodLabel: 'workspace-payload',
                sectionsPresent: ['records'],
                sectionsRequired: ['records', 'goals'],
            });
        expect(providers['risk-monitor'](ctx({}))).toBeNull();
        expect(providers['backup-verification'](ctx({}))).toBeNull();
        const empty = createPayloadObservationProviders(() => null);
        expect(empty.freshness(ctx({ maxAgeHours: 24 })).observedAt).toBeNull();
        expect(empty['failed-import'](ctx({}))).toBeNull();
        expect(empty['renewal-lookahead'](ctx({ lookaheadWindowDays: 30 }))).toBeNull();
    });

    it('renewal lookahead derives read-only events from the register on the IST date', () => {
        // 19:00Z is 00:30 IST next day: the IST date governs.
        expect(istCalendarDate('2026-12-28T19:00:00.000Z')).toBe('2026-12-29');
        expect(istCalendarDate('not-a-date')).toBeNull();
        const registered = {
            ...payload(),
            familyObligations: [
                { id: 'emi', kind: 'emi', label: 'Home EMI', dueDate: '2026-10-05', recurrence: 'monthly' },
                { id: 'tax', kind: 'tax', label: 'Advance tax', dueDate: '2027-01-15', recurrence: 'none' },
            ],
            insurancePolicies: [{
                id: 'pol-1', policyName: 'Family health', insurer: 'Example Assurance',
                nextPremiumDate: '2026-12-20', premiumFrequency: 'annual',
                renewalDate: '2027-01-10', status: 'active',
            }, {
                id: 'pol-2', policyName: 'Closed policy', insurer: 'Example Assurance',
                nextPremiumDate: '2027-01-01', premiumFrequency: 'annual', status: 'closed',
            }],
        };
        const providers = createPayloadObservationProviders(
            () => ({ payload: registered, updatedAt: UPDATED_AT }));
        const observation = providers['renewal-lookahead'](
            { input: { lookaheadWindowDays: 30 }, asOf: '2026-12-28T19:00:00.000Z' });
        expect(observation.asOfDate).toBe('2026-12-29');
        expect(observation.windowDays).toBe(30);
        // Latest past occurrence once per recurring item (overdue),
        // then in-window occurrences; closed policy excluded.
        expect(observation.events.map((event) => `${event.date} ${event.label}`)).toEqual([
            '2026-12-05 Home EMI',
            '2026-12-20 Family health premium (Example Assurance)',
            '2027-01-05 Home EMI',
            '2027-01-10 Family health renewal (Example Assurance)',
            '2027-01-15 Advance tax',
        ]);
        // Missing owner window, unrecorded register, and malformed
        // register all fail closed as missing evidence.
        expect(providers['renewal-lookahead']({ input: {}, asOf: NOW })).toBeNull();
        expect(providers['renewal-lookahead'](
            { input: { lookaheadWindowDays: 0 }, asOf: NOW })).toBeNull();
        const unrecorded = createPayloadObservationProviders(
            () => ({ payload: payload(), updatedAt: UPDATED_AT }));
        expect(unrecorded['renewal-lookahead'](
            { input: { lookaheadWindowDays: 30 }, asOf: NOW })).toBeNull();
        const malformed = createPayloadObservationProviders(() => ({
            payload: { ...payload(), familyObligations: [{ label: 'Broken', dueDate: '2027-02-30', recurrence: 'none' }] },
            updatedAt: UPDATED_AT,
        }));
        expect(malformed['renewal-lookahead'](
            { input: { lookaheadWindowDays: 30 }, asOf: NOW })).toBeNull();
        // An explicitly recorded empty register is real evidence.
        const emptyRegister = createPayloadObservationProviders(() => ({
            payload: { ...payload(), familyObligations: [], insurancePolicies: [] },
            updatedAt: UPDATED_AT,
        }));
        expect(emptyRegister['renewal-lookahead'](
            { input: { lookaheadWindowDays: 30 }, asOf: NOW }).events).toEqual([]);
    });
});

describe('committee/automation HTTP wiring', () => {
    it('runs a committee through the workforce runtime and persists across restart', async () => {
        const first = await startServer();
        // Rebuild with configured stores in the same directory.
        const { origin } = await startServer(configured(first.directory), first.directory);
        const directory = first.directory;
        const roles = await (await fetch(`${origin}/api/v1/investment-committee/roles`)).json();
        expect(roles.roles).toHaveLength(7);
        const created = await postJson(origin, '/api/v1/investment-committee/runs',
            { runId: 'run-1', brief: brief(), maxRetries: 1 });
        expect(created.status).toBe(201);
        const { run } = await created.json();
        expect(run.status).toBe('completed');
        expect(run.assessments).toHaveLength(7);
        // Missing fundamentals/valuation/portfolio defer, never invent.
        expect(run.decision.recommendation).toBe('defer-insufficient-data');
        expect(run.decision.requiresOwnerApproval).toBe(true);
        expect(run.decision.executesTrades).toBe(false);
        const history = await (await fetch(
            `${origin}/api/v1/investment-committee/runs/run-1/history`)).json();
        expect(history.tasks).toHaveLength(7);
        expect(history.tasks.every((task) => task.state === 'completed')).toBe(true);

        const restarted = await startServer(configured(directory), directory);
        const runs = await (await fetch(
            `${restarted.origin}/api/v1/investment-committee/runs`)).json();
        expect(runs.runs.map((entry) => entry.runId)).toEqual(['run-1']);
        const replay = await postJson(restarted.origin, '/api/v1/investment-committee/runs',
            { runId: 'run-1', brief: brief(), maxRetries: 1 });
        expect(replay.status).toBe(201);
    });

    it('defines a durable job, ticks explicitly over payload observations, persists', async () => {
        const first = await startServer();
        const { origin } = await startServer(configured(first.directory), first.directory);
        const directory = first.directory;
        const definition = {
            jobId: 'data.freshness',
            workflowKind: 'freshness',
            schedule: { kind: 'interval', everyMinutes: 60, anchorAt: '2026-12-28T03:00:00.000Z' },
            overlapPolicy: 'skip',
            misfirePolicy: 'run-once',
            retry: { maxAttempts: 2, baseDelayMs: 60_000, maxDelayMs: 600_000 },
            input: { maxAgeHours: 24 },
        };
        const validate = '/api/v1/automation/validate';
        const draft = await postJson(origin, validate, { definition });
        expect(draft.status).toBe(200);
        expect(await draft.json()).toMatchObject({ registered: false, definition: { jobId: definition.jobId } });
        expect((await postJson(origin, validate, { definition: {} })).status).toBe(400);
        expect((await (await fetch(origin + '/api/v1/automation/jobs')).json()).jobs).toEqual([]);
        const defined = await postJson(origin, '/api/v1/automation/jobs', { definition });
        expect(defined.status).toBe(201);
        const ticked = await postJson(origin, '/api/v1/automation/tick', { asOf: NOW });
        expect(ticked.status).toBe(200);
        const runs = await (await fetch(`${origin}/api/v1/automation/runs`)).json();
        expect(runs.runs).toHaveLength(1);
        expect(runs.runs[0].status).toBe('succeeded');
        expect(runs.runs[0].output.status).toBe('fresh');
        expect(runs.runs[0].output.observedAt).toBe(UPDATED_AT);

        // A risk-monitor job has no real source: evidence-missing, not a pass.
        const risk = await postJson(origin, '/api/v1/automation/jobs', {
            definition: { ...definition, jobId: 'risk.monitor', workflowKind: 'risk-monitor', input: {} },
        });
        expect(risk.status).toBe(201);
        const runNow = await postJson(origin, '/api/v1/automation/jobs/risk.monitor/run', {});
        expect(runNow.status).toBe(200);
        expect((await runNow.json()).run.output.status).toBe('evidence-missing');

        const restarted = await startServer(configured(directory), directory);
        const paused = await postJson(restarted.origin, '/api/v1/automation/jobs/risk.monitor/pause', {});
        expect(paused.status).toBe(200);
        expect((await paused.json()).job.status).toBe('paused');
        const jobs = await (await fetch(`${restarted.origin}/api/v1/automation/jobs`)).json();
        expect(jobs.jobs.find(job => job.definition.jobId === 'risk.monitor').status).toBe('paused');
        expect(jobs.jobs.map((job) => job.definition.jobId).sort())
            .toEqual(['data.freshness', 'risk.monitor']);
        const audit = await (await fetch(`${restarted.origin}/api/v1/automation/audit`)).json();
        expect(audit.audit.length).toBeGreaterThan(0);
    });

    it('answers 503 unconfigured and enforces the operator gate when enabled', async () => {
        const bare = await startServer();
        expect((await fetch(`${bare.origin}/api/v1/investment-committee/roles`)).status).toBe(503);
        expect((await fetch(`${bare.origin}/api/v1/automation/jobs`)).status).toBe(503);

        const gated = await startServer(configured(bare.directory, {
            operatorAuth: { enabled: true, token: 'test-operator-token-1234567890abcdef' },
        }));
        expect((await fetch(`${gated.origin}/api/v1/automation/jobs`)).status).toBe(401);
        const allowed = await fetch(`${gated.origin}/api/v1/automation/jobs`, {
            headers: { Authorization: 'Bearer test-operator-token-1234567890abcdef' },
        });
        expect(allowed.status).toBe(200);
    });

    it('fails closed on a tampered automation store without resetting it', async () => {
        const first = await startServer();
        const { origin } = await startServer(configured(first.directory), first.directory);
        const directory = first.directory;
        expect((await fetch(`${origin}/api/v1/automation/jobs`)).status).toBe(200);
        const storePath = join(directory, 'durable-automation.json');
        const original = await readFile(storePath, 'utf8').catch(() => null);
        await writeFile(storePath, '{"version":1,"checksum":"deadbeef","state":{}}', 'utf8');
        const tampered = await startServer(configured(directory), directory);
        const response = await fetch(`${tampered.origin}/api/v1/automation/jobs`);
        expect(response.status).toBe(500);
        expect(await readFile(storePath, 'utf8')).toContain('deadbeef');
        expect(original === null || typeof original === 'string').toBe(true);
    });
});

describe('WP30-17B automation timer wiring (§9.5 1A/2A)', () => {
    const LATER = '2026-12-28T06:30:00.000Z'; // NOW + 3h
    const definition = (jobId, workflowKind, input) => ({
        jobId, workflowKind,
        schedule: { kind: 'interval', everyMinutes: 60, anchorAt: '2026-12-28T03:00:00.000Z' },
        overlapPolicy: 'skip', misfirePolicy: 'run-once',
        retry: { maxAttempts: 1, baseDelayMs: 60_000, maxDelayMs: 60_000 },
        input,
    });
    const close = (server) => {
        servers.splice(servers.indexOf(server), 1);
        return new Promise((resolve) => server.close(resolve));
    };

    it('starts on listen at start+1h, reports missed once on restart, pause persists', async () => {
        const first = await startServer();
        const started = await startServer(configured(first.directory), first.directory);
        const directory = first.directory;
        for (const job of [
            definition('data.freshness', 'freshness', { maxAgeHours: 24 }),
            definition('snapshot.prompt', 'snapshot', { maxAgeHours: 24 }),
            definition('risk.monitor', 'risk-monitor', {}),
        ]) {
            expect((await postJson(started.origin, '/api/v1/automation/jobs', { definition: job })).status).toBe(201);
        }
        let timer = (await (await fetch(`${started.origin}/api/v1/automation/timer`)).json());
        expect(timer.snapshotPromptOnly).toBe(true);
        expect(timer.hostScheduler).toBe(false);
        expect(timer.externalDelivery).toBe(false);
        expect(timer.timer.state).toBe('running');
        expect(timer.timer.intervalSeconds).toBe(3600);
        expect(timer.timer.templates).toEqual([
            'data-freshness-check', 'snapshot-capture-prompt', 'backup-verification',
            'reconciliation-report', 'renewal-lookahead',
        ]);
        // §9.5-1A: first tick start + 1h, nothing executed at start.
        expect(timer.timer.lastTickAt).toBeNull();
        expect(timer.timer.nextTickAt).toBe('2026-12-28T04:30:00.000Z');
        expect((await (await fetch(`${started.origin}/api/v1/automation/runs`)).json()).runs).toEqual([]);
        // Non-allowlisted legacy kind is listed not-schedulable.
        expect(timer.timer.refusedJobs.map((entry) => entry.jobId)).toEqual(['risk.monitor']);
        await close(started.server);

        // Restart 3h later: missed reported once per eligible job,
        // zero burst executions, cadence resumes from restart.
        const restarted = await startServer(
            configured(directory, { workforceNow: () => LATER }), directory);
        timer = (await (await fetch(`${restarted.origin}/api/v1/automation/timer`)).json());
        expect(timer.timer.state).toBe('running');
        expect(timer.timer.nextTickAt).toBe('2026-12-28T07:30:00.000Z');
        expect(timer.timer.missedReports.map((entry) => entry.jobId).sort())
            .toEqual(['data.freshness', 'snapshot.prompt']);
        expect((await (await fetch(`${restarted.origin}/api/v1/automation/runs`)).json()).runs).toEqual([]);

        // Pause: exact-keys discipline, audited, persisted.
        expect((await postJson(restarted.origin, '/api/v1/automation/timer/pause', { extra: 1 })).status).toBe(400);
        const paused = await postJson(restarted.origin, '/api/v1/automation/timer/pause', {});
        expect(paused.status).toBe(200);
        expect((await paused.json()).timer.state).toBe('paused');
        expect((await postJson(restarted.origin, '/api/v1/automation/timer/pause', {})).status).toBe(409);
        expect((await fetch(`${restarted.origin}/api/v1/automation/timer/pause`)).status).toBe(405);
        const audit = (await (await fetch(`${restarted.origin}/api/v1/automation/audit`)).json()).audit;
        expect(audit.some((entry) => entry.action === 'timer.paused')).toBe(true);

        // Manual tick retained while paused, same guard; the
        // snapshot template only records a prompt outcome — no
        // snapshot is captured (§9.5-2A).
        const ticked = await postJson(restarted.origin, '/api/v1/automation/tick', { asOf: LATER });
        expect(ticked.status).toBe(200);
        const runs = (await (await fetch(`${restarted.origin}/api/v1/automation/runs`)).json()).runs;
        const snapshotRun = runs.find((run) => run.jobId === 'snapshot.prompt');
        expect(snapshotRun.output.workflow).toBe('snapshot');
        expect(snapshotRun.output.checksumVerified).toBeNull();
        await close(restarted.server);

        // Pause survives restart: still paused, nothing scheduled.
        const pausedRestart = await startServer(
            configured(directory, { workforceNow: () => LATER }), directory);
        timer = (await (await fetch(`${pausedRestart.origin}/api/v1/automation/timer`)).json());
        expect(timer.timer.state).toBe('paused');
        expect(timer.timer.nextTickAt).toBeNull();
        expect(timer.timer.pausedAt).toBe(LATER);
        const resumed = await postJson(pausedRestart.origin, '/api/v1/automation/timer/resume', {});
        expect(resumed.status).toBe(200);
        const resumedTimer = (await resumed.json()).timer;
        expect(resumedTimer.state).toBe('running');
        expect(resumedTimer.nextTickAt).toBe('2026-12-28T07:30:00.000Z');
        const auditAfter = (await (await fetch(`${pausedRestart.origin}/api/v1/automation/audit`)).json()).audit;
        expect(auditAfter.some((entry) => entry.action === 'timer.resumed')).toBe(true);
    });

    it('answers 503 for the timer when automation is unconfigured', async () => {
        const bare = await startServer();
        expect((await fetch(`${bare.origin}/api/v1/automation/timer`)).status).toBe(503);
        expect((await postJson(bare.origin, '/api/v1/automation/timer/pause', {})).status).toBe(503);
    });
});
