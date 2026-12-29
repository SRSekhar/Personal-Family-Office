import { join as fixtureJoin } from 'node:path';
import { tmpdir as fixtureTmpdir } from 'node:os';
/* global fetch */
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createDashboardServer } from './serve.mjs';
import {
    createWorkforceService,
    parseMaxAgeDays,
    resolveWorkforceStorePath,
    validateSubmitTaskBody,
} from './workforce-service.mjs';

// Synthetic payload only; timestamps are IST. "Now" is fixed so the
// context build is deterministic under TZ=Asia/Kolkata and UTC alike.
const NOW = '2026-12-28T09:00:00+05:30';

function syntheticPayload() {
    return {
        schemaVersion: 16,
        currency: 'INR',
        exportedAt: '2026-12-27T09:00:00+05:30',
        records: [
            { name: 'Savings account', category: 'cash', type: 'asset', value: 250_000 },
            { name: 'Home loan', category: 'mortgage', type: 'liability', value: 100_000 },
        ],
        goals: [{
            id: 'education', name: 'Child education', targetAmount: 2_000_000,
            currentAmount: 500_000, targetDate: '2030-01-01',
            createdAt: '2026-01-01T09:00:00+05:30',
            updatedAt: '2026-12-25T09:00:00+05:30',
        }],
        cashFlowEntries: [{
            id: 'cf-salary', date: '2026-12-24', type: 'income', category: 'salary',
            description: 'December salary', amount: 150_000, recurring: true,
        }],
    };
}

const temporaryDirectories = [];
const servers = [];

async function temporaryDirectory() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-workforce-test-'));
    temporaryDirectories.push(directory);
    return directory;
}

function serviceIn(directory, payload = syntheticPayload()) {
    return createWorkforceService({
        storePath: join(directory, 'workforce-runtime.json'),
        payloadProvider: () => (payload === null
            ? null
            : { payload, updatedAt: '2026-12-27T10:00:00+05:30' }),
        now: () => NOW,
    });
}

async function startServer(options = {}) {
    const directory = await temporaryDirectory();
    const root = join(directory, 'public');
    await mkdir(root);
    await writeFile(join(root, 'index.html'), '<!doctype html><title>Local PFO</title>', 'utf8');
    const server = createDashboardServer(root, options);
    servers.push(server);
    server.listen(0, '127.0.0.1');
    if (!server.listening) await once(server, 'listening');
    return { origin: `http://127.0.0.1:${server.address().port}`, directory, server };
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

describe('workforce service validation', () => {
    it('resolves the store beside the database and fails closed on relative overrides', () => {
        expect(resolveWorkforceStorePath({}, fixtureJoin(fixtureTmpdir(), 'pfo', 'pfo-os.sqlite')))
            .toBe(fixtureJoin(fixtureTmpdir(), 'pfo', 'workforce-runtime.json'));
        expect(resolveWorkforceStorePath({ PFO_WORKFORCE_STORE_PATH: '/elsewhere/wf.json' }, null))
            .toBe('/elsewhere/wf.json');
        expect(() => resolveWorkforceStorePath({ PFO_WORKFORCE_STORE_PATH: 'relative.json' }, null))
            .toThrow(/must be an absolute path/);
        expect(resolveWorkforceStorePath({}, null)).toBeNull();
    });

    it('rejects unknown fields, missing retry budget and bad bounds', () => {
        expect(() => validateSubmitTaskBody({
            specialist: 'portfolio', title: 'x', maxRetries: 1, surprise: true,
        })).toThrow(/unknown field/);
        expect(() => validateSubmitTaskBody({ specialist: 'portfolio', title: 'x' }))
            .toThrow(/maxRetries is required/);
        expect(() => validateSubmitTaskBody({
            specialist: 'portfolio', title: 'x', maxRetries: 6,
        })).toThrow(/between 0 and 5/);
        expect(() => validateSubmitTaskBody({
            specialist: 'portfolio', title: 'x', maxRetries: 1, actionClass: 'admin',
        })).toThrow(/actionClass must be one of/);
        expect(() => parseMaxAgeDays('0')).toThrow(/between 1 and 365/);
        expect(parseMaxAgeDays(null)).toBe(7);
    });
});

describe('workforce service runtime', () => {
    it('submits, executes the real handler over the actual payload, and persists across restart', async () => {
        const directory = await temporaryDirectory();
        const service = serviceIn(directory);
        const agents = await service.agents();
        expect(agents.agents).toHaveLength(15);
        expect(agents.agents.filter((agent) => agent.handlerAvailable)).toHaveLength(9);
        expect(agents.specialists).toContain('data-quality');

        const { task, replayed } = await service.submitTask({
            specialist: 'data-quality', title: 'Validate household data',
            idempotencyKey: 'closure-a-1', maxRetries: 1,
        });
        expect(replayed).toBe(false);
        expect(task.state).toBe('queued');

        const replay = await service.submitTask({
            specialist: 'data-quality', title: 'Validate household data',
            idempotencyKey: 'closure-a-1', maxRetries: 1,
        });
        expect(replay.replayed).toBe(true);
        expect(replay.task.id).toBe(task.id);
        await expect(service.submitTask({
            specialist: 'portfolio', title: 'Different payload',
            idempotencyKey: 'closure-a-1', maxRetries: 1,
        })).rejects.toMatchObject({ statusCode: 409 });

        const ran = await service.runTask(task.id);
        expect(ran.task.state).toBe('completed');
        expect(ran.task.result.specialist).toBe('data-quality');
        expect(ran.task.result.missingData).toContain('investments');
        expect(ran.task.result.evidenceRefs.length).toBeGreaterThan(0);

        // Restart: a fresh service over the same store file sees the
        // task, its result and the append-only audit.
        const restarted = serviceIn(directory, null);
        const tasks = await restarted.listTasks();
        expect(tasks.tasks).toHaveLength(1);
        expect(tasks.tasks[0].state).toBe('completed');
        expect((await restarted.listResults()).results).toHaveLength(1);
        const audit = await restarted.audit(100);
        expect(audit.audit.map((entry) => entry.type)).toContain('task-submitted');
        expect(audit.audit.map((entry) => entry.type)).toContain('task-completed');
        expect((await restarted.status()).taskCounts.completed).toBe(1);
    });

    it('builds context with provenance and runs deterministic workflows from the payload', async () => {
        const service = serviceIn(await temporaryDirectory());
        const context = await service.context();
        expect(context.currency).toBe('INR');
        expect(context.sections.map((section) => section.kind))
            .toEqual(expect.arrayContaining(['assets', 'liabilities', 'cashflows', 'goals']));
        expect(context.missingData.map((entry) => entry.section)).toContain('investments');
        expect(context.provenanceTotal).toBeGreaterThan(0);
        expect(context.provenance[0]).toHaveProperty('evidenceId');
        expect(context.provenance[0]).toHaveProperty('collection');
        expect(context.confidence.scoreBps).toBeGreaterThan(0);

        const { workflows } = await service.workflows();
        expect(workflows.map((workflow) => workflow.kind)).toEqual([
            'portfolio-health', 'allocation-drift', 'concentration', 'fire-readiness',
            'goal-progress', 'data-quality', 'reconciliation-exceptions',
        ]);
        const goal = await service.workflow('goal-progress');
        expect(goal.workflow.kind).toBe('goal-progress');
        await expect(service.workflow('nope')).rejects.toMatchObject({ statusCode: 404 });
    });

    it('refuses context, workflows and execution without a saved payload, without consuming attempts', async () => {
        const service = serviceIn(await temporaryDirectory(), null);
        const { task } = await service.submitTask({
            specialist: 'portfolio', title: 'Needs payload', maxRetries: 0,
        });
        await expect(service.context()).rejects.toMatchObject({ statusCode: 409 });
        await expect(service.workflows()).rejects.toMatchObject({ statusCode: 409 });
        await expect(service.runTask(task.id)).rejects.toMatchObject({ statusCode: 409 });
        const after = await service.getTask(task.id);
        expect(after.task.state).toBe('queued');
        expect(after.task.attempts).toBe(0);
    });

    it('gates write behind recorded approval and refuses paid/trade execution', async () => {
        const service = serviceIn(await temporaryDirectory());
        const write = (await service.submitTask({
            specialist: 'portfolio',
            title: 'Write-class task', actionClass: 'write', maxRetries: 0,
        })).task;
        await expect(service.runTask(write.id)).rejects.toMatchObject({ statusCode: 403 });
        await expect(service.recordApproval(write.id, {
            actionClass: 'read', approvedBy: 'Sekhar',
        })).rejects.toThrow(/does not match/);
        const { approval } = await service.recordApproval(write.id, {
            actionClass: 'write', approvedBy: 'Sekhar', note: 'Reviewed',
        });
        expect(approval.taskId).toBe(write.id);
        expect((await service.runTask(write.id)).task.state).toBe('completed');
        expect((await service.listApprovals(write.id)).approvals).toHaveLength(1);

        for (const actionClass of ['paid', 'trade']) {
            const gated = (await service.submitTask({
                specialist: 'portfolio', title: `${actionClass} task`,
                actionClass, maxRetries: 0,
            })).task;
            await service.recordApproval(gated.id, { actionClass, approvedBy: 'Sekhar' });
            await expect(service.runTask(gated.id)).rejects.toMatchObject({ statusCode: 403 });
            expect((await service.getTask(gated.id)).task.state).toBe('queued');
            const cancelled = await service.cancelTask(gated.id, { reason: 'Gate stays off' });
            expect(cancelled.task.state).toBe('cancelled');
        }
    });

    it('rejects handler-less specialists and fails closed on a corrupt store', async () => {
        const directory = await temporaryDirectory();
        const service = serviceIn(directory);
        await expect(service.submitTask({
            specialist: 'tax-research', title: 'No handler', maxRetries: 0,
        })).rejects.toThrow(/handler-less/);
        await service.submitTask({ specialist: 'risk', title: 'Persist me', maxRetries: 0 });
        const storePath = join(directory, 'workforce-runtime.json');
        const sealed = JSON.parse(await readFile(storePath, 'utf8'));
        sealed.state.tasks[0].title = 'Tampered title';
        await writeFile(storePath, JSON.stringify(sealed), 'utf8');
        const corrupted = serviceIn(directory);
        await expect(corrupted.status()).rejects.toMatchObject({ statusCode: 500 });
        // The tampered file is left exactly as found, never reset.
        const after = JSON.parse(await readFile(storePath, 'utf8'));
        expect(after.state.tasks[0].title).toBe('Tampered title');
    });
});

describe('workforce HTTP API', () => {
    it('answers 503 when workforce storage is not configured', async () => {
        const { origin } = await startServer();
        const response = await fetch(`${origin}/api/v1/workforce/status`);
        expect(response.status).toBe(503);
    });

    it('serves submit/run/list/context/workflows and survives a server restart', async () => {
        const directory = await temporaryDirectory();
        const storePath = join(directory, 'workforce-runtime.json');
        const options = {
            workforceStorePath: storePath,
            workforcePayloadProvider: () => ({
                payload: syntheticPayload(), updatedAt: '2026-12-27T10:00:00+05:30',
            }),
            workforceNow: () => NOW,
        };
        const first = await startServer(options);

        const status = await (await fetch(`${first.origin}/api/v1/workforce/status`)).json();
        expect(status.paidAi).toBe('gated-off');
        expect(status.persisted).toBe(true);

        const created = await postJson(first.origin, '/api/v1/workforce/tasks', {
            specialist: 'chief-analyst', title: 'Synthesise findings',
            idempotencyKey: 'http-1', maxRetries: 1,
        });
        expect(created.status).toBe(201);
        const { task } = await created.json();

        const replay = await postJson(first.origin, '/api/v1/workforce/tasks', {
            specialist: 'chief-analyst', title: 'Synthesise findings',
            idempotencyKey: 'http-1', maxRetries: 1,
        });
        expect(replay.status).toBe(200);
        expect((await replay.json()).replayed).toBe(true);

        const invalid = await postJson(first.origin, '/api/v1/workforce/tasks', {
            specialist: 'chief-analyst', title: 'x', maxRetries: 1, extra: 1,
        });
        expect(invalid.status).toBe(400);

        const ran = await postJson(
            first.origin, `/api/v1/workforce/tasks/${task.id}/run`, {},
        );
        expect(ran.status).toBe(200);
        expect((await ran.json()).task.state).toBe('completed');

        const context = await (await fetch(`${first.origin}/api/v1/workforce/context`)).json();
        expect(context.currency).toBe('INR');
        expect(context.provenanceTotal).toBeGreaterThan(0);
        const workflows = await (await fetch(`${first.origin}/api/v1/workforce/workflows`)).json();
        expect(workflows.workflows).toHaveLength(7);
        const agents = await (await fetch(`${first.origin}/api/v1/workforce/agents`)).json();
        expect(agents.agents).toHaveLength(15);
        expect((await fetch(`${first.origin}/api/v1/workforce/nope`)).status).toBe(404);
        expect((await fetch(`${first.origin}/api/v1/workforce/tasks`, { method: 'DELETE' })).status)
            .toBe(405);

        // Restart against the same store file: persisted state returns.
        await new Promise((resolve) => first.server.close(resolve));
        servers.splice(servers.indexOf(first.server), 1);
        const second = await startServer(options);
        const tasks = await (await fetch(`${second.origin}/api/v1/workforce/tasks`)).json();
        expect(tasks.tasks).toHaveLength(1);
        expect(tasks.tasks[0].state).toBe('completed');
        const results = await (await fetch(`${second.origin}/api/v1/workforce/results`)).json();
        expect(results.results).toHaveLength(1);
        const audit = await (await fetch(`${second.origin}/api/v1/workforce/audit`)).json();
        expect(audit.total).toBeGreaterThan(0);
        const approvals = await (await fetch(`${second.origin}/api/v1/workforce/approvals`)).json();
        expect(approvals.approvals).toEqual([]);
    });

    it('keeps workforce routes behind the operator gate when enabled', async () => {
        const directory = await temporaryDirectory();
        const token = 'workforce-operator-token-0123456789abcdef';
        const { origin } = await startServer({
            workforceStorePath: join(directory, 'workforce-runtime.json'),
            workforcePayloadProvider: () => null,
            operatorAuth: { enabled: true, token },
        });
        expect((await fetch(`${origin}/api/v1/workforce/status`)).status).toBe(401);
        const authorised = await fetch(`${origin}/api/v1/workforce/status`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        expect(authorised.status).toBe(200);
        const crossSite = await fetch(`${origin}/api/v1/workforce/tasks`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                Origin: 'http://evil.example',
            },
            body: JSON.stringify({ specialist: 'risk', title: 'x', maxRetries: 0 }),
        });
        expect(crossSite.status).toBe(403);
    });
});
