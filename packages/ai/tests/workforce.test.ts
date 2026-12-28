import { describe, expect, it } from 'vitest';

import { createWorkforce, WORKFORCE_ROLES, WorkforceError } from '../src/workforce.js';
import type { Workforce } from '../src/workforce.js';

const AT = '2026-12-28T00:00:00.000Z';

function workforce(): Workforce {
    return createWorkforce({ now: () => AT });
}

function enabledPortfolio(wf: Workforce): void {
    wf.enableAgent('portfolio');
}

describe('agent registry', () => {
    it('pre-registers exactly the 15 specialist roles, all disabled with read-only tools', () => {
        const wf = workforce();
        expect(WORKFORCE_ROLES).toHaveLength(15);
        expect(wf.listRoles().map((role) => role.id)).toEqual([
            'chief-analyst',
            'portfolio',
            'equity',
            'mutual-fund',
            'quant',
            'trading-strategy',
            'risk',
            'planner',
            'tax-research',
            'reconciliation',
            'market-intel',
            'data-quality',
            'compliance',
            'reporting',
            'operations',
        ]);
        const agents = wf.listAgents();
        expect(agents).toHaveLength(15);
        for (const agent of agents) {
            expect(agent.status).toBe('disabled');
            expect(agent.capabilities.length).toBeGreaterThan(0);
            expect(agent.toolPermissions.length).toBeGreaterThan(0);
            expect(agent.toolPermissions.every((permission) => permission.access === 'read')).toBe(
                true,
            );
        }
    });

    it('registers additional agents per role and refuses duplicates and unknown roles', () => {
        const wf = workforce();
        const extra = wf.registerAgent({ id: 'portfolio-2', role: 'portfolio' });
        expect(extra.status).toBe('disabled');
        expect(extra.capabilities).toContain('portfolio-analysis');
        expect(() => wf.registerAgent({ id: 'portfolio-2', role: 'portfolio' })).toThrow(
            WorkforceError,
        );
        expect(() => wf.registerAgent({ id: 'x', role: 'nope' as never })).toThrow(
            'Unknown workforce role',
        );
        expect(wf.getAgent('missing')).toBeUndefined();
    });

    it('enable/disable are explicit and audited', () => {
        const wf = workforce();
        expect(wf.enableAgent('risk').status).toBe('enabled');
        expect(wf.disableAgent('risk', { reason: 'maintenance' }).status).toBe('disabled');
        const types = wf.auditLog().map((entry) => entry.type);
        expect(types).toContain('agent-enabled');
        expect(types).toContain('agent-disabled');
        expect(() => wf.enableAgent('missing')).toThrow('Unknown agent');
    });

    it('tool permissions are explicit: grant and revoke write access', () => {
        const wf = workforce();
        const granted = wf.grantToolPermission('reporting', {
            tool: 'reports.write',
            access: 'write',
        });
        expect(granted.toolPermissions).toContainEqual({ tool: 'reports.write', access: 'write' });
        const revoked = wf.revokeToolPermission('reporting', 'reports.write', 'write');
        expect(revoked.toolPermissions).not.toContainEqual({
            tool: 'reports.write',
            access: 'write',
        });
        expect(() => wf.grantToolPermission('reporting', { tool: '', access: 'read' })).toThrow(
            WorkforceError,
        );
    });

    it('returned snapshots are frozen copies that cannot mutate internal state', () => {
        const wf = workforce();
        const agent = wf.getAgent('portfolio');
        expect(agent).toBeDefined();
        expect(Object.isFrozen(agent)).toBe(true);
        expect(Object.isFrozen(agent?.capabilities)).toBe(true);
        expect(() => {
            (agent as { status: string }).status = 'enabled';
        }).toThrow();
        expect(wf.getAgent('portfolio')?.status).toBe('disabled');
    });
});

describe('task lifecycle', () => {
    it('creates queued read tasks with zero cost and runs them end to end', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        const task = wf.createTask({
            id: 't1',
            title: 'Allocation review',
            requiredCapability: 'allocation-review',
            maxRetries: 0,
            inputRefs: ['snapshot:2026-12-28'],
        });
        expect(task.state).toBe('queued');
        expect(task.actionClass).toBe('read');
        expect(task.costAmountMinor).toBe(0);
        expect(task.costCurrency).toBeUndefined();
        expect(task.inputTokens).toBe(0);
        wf.assignTask('t1', 'portfolio');
        expect(wf.startTask('t1').state).toBe('running');
        const done = wf.completeTask('t1', {
            outputRefs: ['report:allocation'],
            evidenceRefs: ['snapshot:2026-12-28'],
        });
        expect(done.state).toBe('completed');
        expect(done.outputRefs).toEqual(['report:allocation']);
        expect(done.costAmountMinor).toBe(0);
        expect(wf.costTotals()).toEqual([]);
        expect(wf.listTasks('completed')).toHaveLength(1);
    });

    it('requires an explicit non-negative retry limit and unique ids', () => {
        const wf = workforce();
        expect(() =>
            wf.createTask({ id: 'a', title: 'x', requiredCapability: 'review', maxRetries: -1 }),
        ).toThrow('maxRetries');
        expect(() =>
            wf.createTask({ id: 'a', title: 'x', requiredCapability: 'review', maxRetries: 1.5 }),
        ).toThrow('maxRetries');
        wf.createTask({ id: 'a', title: 'x', requiredCapability: 'review', maxRetries: 0 });
        expect(() =>
            wf.createTask({ id: 'a', title: 'y', requiredCapability: 'review', maxRetries: 0 }),
        ).toThrow('already exists');
    });

    it('assignment requires an enabled agent holding the capability', () => {
        const wf = workforce();
        wf.createTask({
            id: 't1',
            title: 'x',
            requiredCapability: 'allocation-review',
            maxRetries: 0,
        });
        // Disabled by default.
        expect(() => wf.assignTask('t1', 'portfolio')).toThrow('disabled');
        wf.enableAgent('equity');
        // Enabled but wrong capability.
        expect(() => wf.assignTask('t1', 'equity')).toThrow('does not hold capability');
        enabledPortfolio(wf);
        expect(wf.assignTask('t1', 'portfolio').assignedAgentId).toBe('portfolio');
    });

    it('a task cannot run until its dependencies complete', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.enableAgent('reporting');
        wf.createTask({
            id: 'first',
            title: 'analyse',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 0,
        });
        wf.createTask({
            id: 'second',
            title: 'report',
            requiredCapability: 'report-generation',
            maxRetries: 0,
            dependsOn: ['first'],
        });
        wf.assignTask('first', 'portfolio');
        wf.assignTask('second', 'reporting');
        expect(() => wf.startTask('second')).toThrow(
            'cannot run until dependencies complete: first',
        );
        wf.startTask('first');
        wf.completeTask('first');
        expect(wf.startTask('second').state).toBe('running');
    });

    it('refuses unknown or self dependencies', () => {
        const wf = workforce();
        expect(() =>
            wf.createTask({
                id: 'a',
                title: 'x',
                requiredCapability: 'review',
                maxRetries: 0,
                dependsOn: ['ghost'],
            }),
        ).toThrow('unknown task');
        expect(() =>
            wf.createTask({
                id: 'a',
                title: 'x',
                requiredCapability: 'review',
                maxRetries: 0,
                dependsOn: ['a'],
            }),
        ).toThrow('depend on itself');
    });

    it('enforces state transitions', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 't1',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 0,
        });
        expect(() => wf.startTask('t1')).toThrow('no assigned agent');
        expect(() => wf.completeTask('t1')).toThrow('cannot complete');
        expect(() => wf.failTask('t1', { reason: 'boom' })).toThrow('cannot fail');
        expect(() => wf.unblockTask('t1')).toThrow('not blocked');
        wf.assignTask('t1', 'portfolio');
        wf.blockTask('t1', { reason: 'waiting on data' });
        expect(wf.getTask('t1')?.state).toBe('blocked');
        expect(() => wf.startTask('t1')).toThrow('only queued tasks start');
        wf.unblockTask('t1');
        wf.startTask('t1');
        expect(() => wf.assignTask('t1', 'portfolio')).toThrow('cannot be assigned');
        wf.completeTask('t1');
        expect(() => wf.blockTask('t1', { reason: 'late' })).toThrow('cannot be blocked');
    });
});

describe('approvals and tool permissions', () => {
    it.each(['write', 'paid', 'trade'] as const)(
        'refuses a %s task without a recorded approval, runs with one',
        (actionClass) => {
            const wf = workforce();
            wf.enableAgent('trading-strategy');
            wf.createTask({
                id: 't1',
                title: 'sensitive',
                requiredCapability: 'strategy-research',
                actionClass,
                maxRetries: 0,
            });
            wf.assignTask('t1', 'trading-strategy');
            expect(() => wf.startTask('t1')).toThrow('refused without a recorded approval');
            // Approval for a different action class does not cover it.
            wf.recordApproval({
                id: 'ap-wrong',
                taskId: 't1',
                actionClass: 'read',
                approvedBy: 'Sekhar',
            });
            expect(() => wf.startTask('t1')).toThrow('refused without a recorded approval');
            wf.recordApproval({ id: 'ap-1', taskId: 't1', actionClass, approvedBy: 'Sekhar' });
            expect(wf.startTask('t1').state).toBe('running');
            expect(wf.listApprovals('t1')).toHaveLength(2);
        },
    );

    it('approval records are validated and unique', () => {
        const wf = workforce();
        wf.createTask({ id: 't1', title: 'x', requiredCapability: 'review', maxRetries: 0 });
        expect(() =>
            wf.recordApproval({
                id: 'a',
                taskId: 'ghost',
                actionClass: 'write',
                approvedBy: 'Sekhar',
            }),
        ).toThrow('Unknown task');
        wf.recordApproval({ id: 'a', taskId: 't1', actionClass: 'write', approvedBy: 'Sekhar' });
        expect(() =>
            wf.recordApproval({
                id: 'a',
                taskId: 't1',
                actionClass: 'write',
                approvedBy: 'Sekhar',
            }),
        ).toThrow('already recorded');
    });

    it('a task naming a tool needs an explicit matching permission on the agent', () => {
        const wf = workforce();
        wf.enableAgent('reporting');
        wf.createTask({
            id: 't1',
            title: 'write report',
            requiredCapability: 'report-generation',
            actionClass: 'write',
            tool: 'reports.write',
            maxRetries: 0,
        });
        wf.assignTask('t1', 'reporting');
        wf.recordApproval({ id: 'ap-1', taskId: 't1', actionClass: 'write', approvedBy: 'Sekhar' });
        // Approval alone is not a tool permission: defaults are read-only.
        expect(() => wf.startTask('t1')).toThrow('holds no write permission');
        wf.grantToolPermission('reporting', { tool: 'reports.write', access: 'write' });
        expect(wf.startTask('t1').state).toBe('running');
    });

    it('read tasks may use a default read tool without approval', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 't1',
            title: 'read holdings',
            requiredCapability: 'portfolio-analysis',
            tool: 'holdings.read',
            maxRetries: 0,
        });
        wf.assignTask('t1', 'portfolio');
        expect(wf.startTask('t1').state).toBe('running');
    });
});

describe('retries, suspension and emergency stop', () => {
    it('retries up to the explicit limit, then fails permanently', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 't1',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 1,
        });
        wf.assignTask('t1', 'portfolio');
        wf.startTask('t1');
        const requeued = wf.failTask('t1', { reason: 'transient' });
        expect(requeued.state).toBe('queued');
        expect(requeued.attempts).toBe(1);
        wf.startTask('t1');
        const failed = wf.failTask('t1', { reason: 'still broken' });
        expect(failed.state).toBe('failed');
        expect(failed.attempts).toBe(2);
        expect(failed.failureReason).toBe('still broken');
        expect(() => wf.startTask('t1')).toThrow('only queued tasks start');
    });

    it('maxRetries 0 and non-retryable failures fail immediately', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 'a',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 0,
        });
        wf.createTask({
            id: 'b',
            title: 'y',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 5,
        });
        wf.assignTask('a', 'portfolio');
        wf.assignTask('b', 'portfolio');
        wf.startTask('a');
        expect(wf.failTask('a', { reason: 'boom' }).state).toBe('failed');
        wf.startTask('b');
        expect(wf.failTask('b', { reason: 'fatal', retryable: false }).state).toBe('failed');
    });

    it('emergency suspension blocks running tasks and refuses assignment/start until lifted', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 'run',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 2,
        });
        wf.createTask({
            id: 'wait',
            title: 'y',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 0,
        });
        wf.assignTask('run', 'portfolio');
        wf.startTask('run');
        wf.suspendWorkforce({ reason: 'owner emergency stop' });
        expect(wf.isWorkforceSuspended()).toBe(true);
        expect(wf.getTask('run')?.state).toBe('blocked');
        expect(wf.getTask('run')?.blockedReason).toContain('emergency suspension');
        expect(() => wf.assignTask('wait', 'portfolio')).toThrow('emergency suspension');
        wf.resumeWorkforce();
        expect(wf.isWorkforceSuspended()).toBe(false);
        // Blocked tasks are not silently resumed.
        expect(wf.getTask('run')?.state).toBe('blocked');
        wf.unblockTask('run');
        expect(wf.startTask('run').attempts).toBe(2);
    });

    it('agent suspension blocks its running tasks; resume returns to disabled', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 't1',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 1,
        });
        wf.assignTask('t1', 'portfolio');
        wf.startTask('t1');
        expect(wf.suspendAgent('portfolio', { reason: 'suspect output' }).status).toBe('suspended');
        expect(wf.getTask('t1')?.state).toBe('blocked');
        wf.unblockTask('t1');
        expect(() => wf.startTask('t1')).toThrow('suspended');
        expect(wf.resumeAgent('portfolio').status).toBe('disabled');
        expect(() => wf.startTask('t1')).toThrow('disabled');
        wf.enableAgent('portfolio');
        expect(wf.startTask('t1').state).toBe('running');
        expect(() => wf.resumeAgent('portfolio')).toThrow('not suspended');
    });

    it('disabling an agent after assignment prevents start', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 't1',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 0,
        });
        wf.assignTask('t1', 'portfolio');
        wf.disableAgent('portfolio');
        expect(() => wf.startTask('t1')).toThrow('disabled');
    });
});

describe('audit log, execution history and cost', () => {
    it('audit log is append-only, sequenced and carries input/output/evidence refs', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 't1',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 0,
            inputRefs: ['in:1'],
            evidenceRefs: ['ev:1'],
        });
        wf.assignTask('t1', 'portfolio');
        wf.startTask('t1');
        wf.completeTask('t1', { outputRefs: ['out:1'], evidenceRefs: ['ev:2'] });
        const log = wf.auditLog();
        expect(log.map((entry) => entry.seq)).toEqual(log.map((_, index) => index + 1));
        expect(log.every((entry) => entry.at === AT)).toBe(true);
        const completed = log.find((entry) => entry.type === 'task-completed');
        expect(completed?.inputRefs).toEqual(['in:1']);
        expect(completed?.outputRefs).toEqual(['out:1']);
        expect(completed?.evidenceRefs).toEqual(['ev:1', 'ev:2']);
        expect(Object.isFrozen(log)).toBe(true);
        // Mutating a returned copy does not touch the real log.
        expect(() => {
            (log as unknown[]).push({});
        }).toThrow();
        expect(wf.auditLog()).toHaveLength(log.length);
    });

    it('execution history records every attempt with outcome', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 't1',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 1,
        });
        wf.assignTask('t1', 'portfolio');
        wf.startTask('t1');
        wf.failTask('t1', { reason: 'transient', evidenceRefs: ['ev:fail'] });
        wf.startTask('t1');
        wf.completeTask('t1', { outputRefs: ['out:1'] });
        const history = wf.executionHistory('t1');
        expect(history).toHaveLength(2);
        expect(history[0]).toMatchObject({
            attempt: 1,
            outcome: 'failed',
            agentId: 'portfolio',
            costAmountMinor: 0,
        });
        expect(history[0]?.evidenceRefs).toEqual(['ev:fail']);
        expect(history[1]).toMatchObject({ attempt: 2, outcome: 'completed' });
        expect(history[1]?.outputRefs).toEqual(['out:1']);
    });

    it('cost is zero unless supplied, then tracked per currency without invention', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.enableAgent('reporting');
        wf.createTask({
            id: 'free',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 0,
        });
        wf.createTask({
            id: 'paid',
            title: 'y',
            requiredCapability: 'report-generation',
            maxRetries: 0,
        });
        wf.assignTask('free', 'portfolio');
        wf.assignTask('paid', 'reporting');
        wf.startTask('free');
        wf.completeTask('free');
        wf.startTask('paid');
        const done = wf.completeTask('paid', {
            cost: { amountMinor: 1250, currency: 'INR', inputTokens: 100, outputTokens: 40 },
        });
        expect(done.costAmountMinor).toBe(1250);
        expect(done.costCurrency).toBe('INR');
        expect(done.inputTokens).toBe(100);
        expect(wf.getTask('free')?.costCurrency).toBeUndefined();
        expect(wf.costTotals()).toEqual([{ currency: 'INR', amountMinor: 1250 }]);
    });

    it('rejects invalid supplied costs', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 't1',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 0,
        });
        wf.assignTask('t1', 'portfolio');
        wf.startTask('t1');
        expect(() => wf.completeTask('t1', { cost: { amountMinor: -1, currency: 'INR' } })).toThrow(
            'amountMinor',
        );
        expect(() => wf.completeTask('t1', { cost: { amountMinor: 10, currency: '' } })).toThrow(
            'currency',
        );
        expect(wf.getTask('t1')?.state).toBe('running');
    });

    it('is deterministic under an injected clock and explicit timestamps', () => {
        const run = (): string => {
            const wf = workforce();
            enabledPortfolio(wf);
            wf.createTask({
                id: 't1',
                title: 'x',
                requiredCapability: 'portfolio-analysis',
                maxRetries: 0,
            });
            wf.assignTask('t1', 'portfolio');
            wf.startTask('t1', { at: '2026-12-28T01:00:00.000Z' });
            wf.completeTask('t1', { at: '2026-12-28T02:00:00.000Z' });
            return JSON.stringify({ log: wf.auditLog(), history: wf.executionHistory() });
        };
        expect(run()).toBe(run());
        expect(() =>
            workforce().createTask({
                id: 'bad',
                title: 'x',
                requiredCapability: 'review',
                maxRetries: 0,
                at: 'not-a-date',
            }),
        ).toThrow('ISO timestamp');
    });
});

describe('Day 10 hardening: suspension, disable and exact permissions', () => {
    it('a suspended agent cannot be enabled or disabled directly', () => {
        const wf = workforce();
        wf.enableAgent('portfolio');
        wf.suspendAgent('portfolio', { reason: 'suspect output' });
        expect(() => wf.enableAgent('portfolio')).toThrow(/resume it to disabled first/);
        expect(() => wf.disableAgent('portfolio')).toThrow(/resume it to disabled first/);
        expect(wf.getAgent('portfolio')?.status).toBe('suspended');
        expect(wf.resumeAgent('portfolio').status).toBe('disabled');
        expect(wf.enableAgent('portfolio').status).toBe('enabled');
    });

    it('disabling an agent blocks its running tasks instead of letting them complete', () => {
        const wf = workforce();
        enabledPortfolio(wf);
        wf.createTask({
            id: 't1',
            title: 'x',
            requiredCapability: 'portfolio-analysis',
            maxRetries: 1,
        });
        wf.assignTask('t1', 'portfolio');
        wf.startTask('t1');
        wf.disableAgent('portfolio', { reason: 'maintenance' });
        expect(wf.getTask('t1')?.state).toBe('blocked');
        expect(wf.getTask('t1')?.blockedReason).toContain('Agent disabled: maintenance');
        expect(() => wf.completeTask('t1')).toThrow(/cannot complete/);
        wf.enableAgent('portfolio');
        wf.unblockTask('t1');
        expect(wf.startTask('t1').state).toBe('running');
    });

    it('a write/paid/trade tool grant never satisfies a read task', () => {
        const wf = workforce();
        wf.registerAgent({
            id: 'reader',
            role: 'reporting',
            toolPermissions: [{ tool: 'reports.read', access: 'trade' }],
        });
        wf.enableAgent('reader');
        wf.createTask({
            id: 't1',
            title: 'read report',
            requiredCapability: 'report-generation',
            tool: 'reports.read',
            maxRetries: 0,
        });
        wf.assignTask('t1', 'reader');
        expect(() => wf.startTask('t1')).toThrow(/holds no read permission/);
        wf.grantToolPermission('reader', { tool: 'reports.read', access: 'read' });
        expect(wf.startTask('t1').state).toBe('running');
    });

    it('unknown capabilities are refused at registration and task creation', () => {
        const wf = workforce();
        expect(() =>
            wf.registerAgent({
                id: 'bogus',
                role: 'risk',
                capabilities: ['teleportation' as never],
            }),
        ).toThrow(/Unknown workforce capability/);
        expect(() =>
            wf.createTask({
                id: 't1',
                title: 'x',
                requiredCapability: 'teleportation' as never,
                maxRetries: 0,
            }),
        ).toThrow(/Unknown workforce capability/);
    });
});
