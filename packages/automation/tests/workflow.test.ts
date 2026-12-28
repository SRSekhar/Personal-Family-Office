import { describe, expect, it } from 'vitest';

import {
    AuditLog,
    computeBackoffMs,
    defineWorkflow,
    NonRetryableStepError,
    runWorkflow,
    type WorkflowDefinition,
} from '../src/index.js';

const NOW = '2026-12-28T04:00:00.000Z';
const retry = { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 250 };

const definition: WorkflowDefinition = {
    workflowId: 'nightly.housekeeping',
    version: 1,
    description: 'Verify backup then check drift.',
    steps: [
        { stepId: 'verify-backup', handler: 'backup.verify', retry },
        { stepId: 'check-drift', handler: 'drift.check', retry },
    ],
};

describe('workflow execution', () => {
    it('runs steps in order, passing previous outputs', async () => {
        const run = await runWorkflow({
            definition,
            runId: 'run-1',
            now: () => NOW,
            sleep: () => Promise.resolve(),
            handlers: {
                'backup.verify': () => ({ status: 'verified' }),
                'drift.check': (ctx) => ({
                    backup: ctx.previousOutputs['verify-backup']?.status ?? null,
                }),
            },
        });
        expect(run.status).toBe('succeeded');
        expect(run.failureAlert).toBeNull();
        expect(run.steps[1]?.output).toEqual({ backup: 'verified' });
    });

    it('retries with deterministic capped backoff, then succeeds', async () => {
        const delays: number[] = [];
        let calls = 0;
        const run = await runWorkflow({
            definition,
            runId: 'run-2',
            now: () => NOW,
            sleep: (ms) => {
                delays.push(ms);
                return Promise.resolve();
            },
            handlers: {
                'backup.verify': () => {
                    calls += 1;
                    if (calls < 3) {
                        throw new Error('transient');
                    }
                    return { status: 'verified' };
                },
                'drift.check': () => ({}),
            },
        });
        expect(run.status).toBe('succeeded');
        expect(delays).toEqual([100, 200]);
        expect(computeBackoffMs(retry, 3)).toBe(250);
        expect(run.steps[0]?.attempts.map((a) => a.status)).toEqual([
            'failed',
            'failed',
            'succeeded',
        ]);
    });

    it('exhausted retries fail the run, skip later steps, raise a local alert, audit all', async () => {
        const audit = new AuditLog();
        const run = await runWorkflow({
            definition,
            runId: 'run-3',
            now: () => NOW,
            sleep: () => Promise.resolve(),
            audit,
            handlers: {
                'backup.verify': () => {
                    throw new Error('disk gone');
                },
                'drift.check': () => ({}),
            },
        });
        expect(run.status).toBe('failed');
        expect(run.steps.map((s) => s.status)).toEqual(['failed', 'skipped']);
        expect(run.steps[0]?.attempts).toHaveLength(3);
        expect(run.failureAlert?.channel).toBe('local-record');
        expect(run.failureAlert?.message).toContain('disk gone');
        const actions = audit.history().entries.map((e) => e.action);
        expect(actions).toEqual([
            'workflow.run.started',
            'workflow.step.attempt-failed',
            'workflow.step.attempt-failed',
            'workflow.step.attempt-failed',
            'workflow.run.completed',
        ]);
    });

    it('non-retryable errors stop immediately', async () => {
        const run = await runWorkflow({
            definition,
            runId: 'run-4',
            now: () => NOW,
            sleep: () => Promise.resolve(),
            handlers: {
                'backup.verify': () => {
                    throw new NonRetryableStepError('not configured');
                },
                'drift.check': () => ({}),
            },
        });
        expect(run.steps[0]?.attempts).toHaveLength(1);
        expect(run.status).toBe('failed');
    });

    it('refuses unknown handlers before starting and invalid definitions', async () => {
        await expect(
            runWorkflow({
                definition,
                runId: 'run-5',
                now: () => NOW,
                handlers: { 'backup.verify': () => ({}) },
            }),
        ).rejects.toThrow(/not registered/);
        expect(() =>
            defineWorkflow({
                ...definition,
                steps: [definition.steps[0] as never, definition.steps[0] as never],
            }),
        ).toThrow(/duplicate stepId/);
        expect(() =>
            defineWorkflow({
                ...definition,
                steps: [
                    {
                        stepId: 'a',
                        handler: 'h.x',
                        retry: { maxAttempts: 99, baseDelayMs: 1, maxDelayMs: 1 },
                    },
                ],
            }),
        ).toThrow(/maxAttempts/);
    });
});

describe('Day 10 hardening: handler registry and error bounds', () => {
    it('a handler named "constructor" is not resolved through Object.prototype', async () => {
        const ctorDefinition: WorkflowDefinition = {
            workflowId: 'nightly.ctor',
            version: 1,
            description: 'Prototype-chain probe.',
            steps: [{ stepId: 'only', handler: 'constructor', retry }],
        };
        await expect(
            runWorkflow({
                definition: ctorDefinition,
                runId: 'run-ctor',
                now: () => NOW,
                sleep: () => Promise.resolve(),
                handlers: {},
            }),
        ).rejects.toThrow(/not registered/);
        // An explicitly registered own handler with that name still works.
        const run = await runWorkflow({
            definition: ctorDefinition,
            runId: 'run-ctor-2',
            now: () => NOW,
            sleep: () => Promise.resolve(),
            handlers: { constructor: () => ({ ok: true }) },
        });
        expect(run.status).toBe('succeeded');
    });

    it('bounds recorded error text so audit payloads cannot grow without limit', async () => {
        const audit = new AuditLog();
        const run = await runWorkflow({
            definition,
            runId: 'run-long-error',
            now: () => NOW,
            sleep: () => Promise.resolve(),
            audit,
            handlers: {
                'backup.verify': () => {
                    throw new NonRetryableStepError('x'.repeat(10_000));
                },
                'drift.check': () => ({}),
            },
        });
        expect(run.status).toBe('failed');
        expect(run.steps[0]?.attempts[0]?.error?.length).toBeLessThan(1100);
        expect(run.failureAlert?.message.length).toBeLessThan(1200);
    });
});
