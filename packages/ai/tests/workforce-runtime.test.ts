import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildFinancialContext } from '../src/financial-context.js';
import type { FinancialContext } from '../src/financial-context.js';
import {
    createInMemoryWorkforceRuntimeStore,
    createJsonFileWorkforceRuntimeStore,
    createWorkforceRuntime,
    SPECIALIST_HANDLERS,
    SPECIALIST_IDS,
    WorkforceRuntimeError,
} from '../src/workforce-runtime.js';
import type { WorkforceRuntime, WorkforceRuntimeStore } from '../src/workforce-runtime.js';

const START = Date.parse('2026-12-28T00:00:00.000Z');

function harness(store: WorkforceRuntimeStore = createInMemoryWorkforceRuntimeStore()): {
    runtime: WorkforceRuntime;
    store: WorkforceRuntimeStore;
    advance: (ms: number) => void;
    nowIso: () => string;
    restart: () => WorkforceRuntime;
} {
    let nowMs = START;
    const make = (): WorkforceRuntime =>
        createWorkforceRuntime({
            store,
            now: () => new Date(nowMs).toISOString(),
            defaultLeaseMs: 10_000,
            defaultTimeoutMs: 60_000,
            retryBackoffMs: 1_000,
        });
    return {
        runtime: make(),
        store,
        advance: (ms: number) => {
            nowMs += ms;
        },
        nowIso: () => new Date(nowMs).toISOString(),
        restart: make,
    };
}

function context(nowIso: string): FinancialContext {
    const source = [{ id: 'ledger', kind: 'ledger' as const, label: 'Ledger' }];
    return buildFinancialContext(
        {
            assets: {
                asOf: nowIso,
                sources: source,
                items: [
                    {
                        id: 'bank',
                        label: 'Bank',
                        category: 'cash',
                        valuePaise: 1_000_000,
                        evidenceKind: 'fact',
                        sourceRefIds: ['ledger'],
                    },
                ],
            },
            liabilities: {
                asOf: nowIso,
                sources: source,
                items: [
                    {
                        id: 'loan',
                        label: 'Loan',
                        category: 'home',
                        outstandingPaise: 250_000,
                        evidenceKind: 'fact',
                        sourceRefIds: ['ledger'],
                    },
                ],
            },
            investments: {
                asOf: nowIso,
                sources: source,
                items: [
                    {
                        id: 'holding-1',
                        label: 'Holding 1',
                        instrument: 'ACME',
                        investedPaise: 500_000,
                        evidenceKind: 'fact',
                        sourceRefIds: ['ledger'],
                    },
                ],
            },
            transactions: {
                asOf: nowIso,
                sources: source,
                items: [
                    {
                        id: 'txn-1',
                        label: 'Salary',
                        date: '2026-12-01',
                        amountPaise: 300_000,
                        evidenceKind: 'fact',
                        sourceRefIds: ['ledger'],
                    },
                ],
            },
            cashflows: {
                asOf: nowIso,
                sources: source,
                items: [
                    {
                        id: 'cf-1',
                        label: 'December',
                        periodStart: '2026-12-01',
                        periodEnd: '2026-12-31',
                        amountPaise: 290_000,
                        recurring: true,
                        evidenceKind: 'fact',
                        sourceRefIds: ['ledger'],
                    },
                ],
            },
            goals: {
                asOf: nowIso,
                sources: source,
                items: [
                    {
                        id: 'retire',
                        label: 'Retirement',
                        targetPaise: 10_000_000,
                        savedPaise: 2_500_000,
                        evidenceKind: 'fact',
                        sourceRefIds: ['ledger'],
                    },
                ],
            },
            allocation: {
                asOf: nowIso,
                sources: source,
                items: [
                    {
                        id: 'eq',
                        label: 'Equity',
                        assetClass: 'equity',
                        valuePaise: 700_000,
                        weightBps: 7000,
                        evidenceKind: 'fact',
                        sourceRefIds: ['ledger'],
                    },
                    {
                        id: 'debt',
                        label: 'Debt',
                        assetClass: 'debt',
                        valuePaise: 300_000,
                        weightBps: 3000,
                        evidenceKind: 'fact',
                        sourceRefIds: ['ledger'],
                    },
                ],
            },
        },
        { now: nowIso, maxAgeMs: 86_400_000 },
    );
}

describe('submit and idempotency', () => {
    it('submits, claims and runs a specialist task end to end', () => {
        const { runtime, nowIso } = harness();
        const task = runtime.submit({
            idempotencyKey: 'portfolio-1',
            specialist: 'portfolio',
            title: 'Review allocation',
            maxRetries: 2,
        });
        expect(task.state).toBe('queued');
        expect(task.actionClass).toBe('read');

        const done = runtime.runNext('worker-1', context(nowIso()));
        expect(done?.id).toBe(task.id);
        expect(done?.state).toBe('completed');
        expect(done?.attempts).toBe(1);
        expect(done?.result?.metrics['allocationTotalPaise']).toBe(1_000_000);
        expect(done?.result?.metrics['largestWeightBps']).toBe(7000);
        // Current value unknown for the holding: reported, not invented.
        expect(done?.result?.metrics['currentValuePaise']).toBeNull();
        expect(done?.result?.missingData).toContain('investment-current-values');
        expect(runtime.auditLog().map((entry) => entry.type)).toEqual([
            'task-submitted',
            'task-claimed',
            'task-completed',
        ]);
        expect(runtime.auditLog().map((entry) => entry.seq)).toEqual([1, 2, 3]);
    });

    it('duplicate submission with the same payload returns the existing task', () => {
        const { runtime } = harness();
        const input = {
            idempotencyKey: 'dup-1',
            specialist: 'risk' as const,
            title: 'Risk review',
            maxRetries: 1,
        };
        const first = runtime.submit(input);
        const auditLength = runtime.auditLog().length;
        const second = runtime.submit(input);
        expect(second.id).toBe(first.id);
        expect(runtime.listTasks()).toHaveLength(1);
        expect(runtime.auditLog()).toHaveLength(auditLength);
    });

    it('same idempotency key with a different payload is a conflict', () => {
        const { runtime } = harness();
        runtime.submit({
            idempotencyKey: 'dup-2',
            specialist: 'risk',
            title: 'Risk review',
            maxRetries: 1,
        });
        expect(() =>
            runtime.submit({
                idempotencyKey: 'dup-2',
                specialist: 'risk',
                title: 'Other',
                maxRetries: 1,
            }),
        ).toThrowError(expect.objectContaining({ code: 'idempotency-conflict' }));
        expect(runtime.listTasks()).toHaveLength(1);
    });

    it('rejects unknown specialists and unbounded retries', () => {
        const { runtime } = harness();
        expect(() =>
            runtime.submit({
                idempotencyKey: 'x',
                specialist: 'nope' as never,
                title: 'T',
                maxRetries: 0,
            }),
        ).toThrow(WorkforceRuntimeError);
        expect(() =>
            runtime.submit({
                idempotencyKey: 'y',
                specialist: 'risk',
                title: 'T',
                maxRetries: -1,
            }),
        ).toThrow(WorkforceRuntimeError);
    });
});

describe('approval gate', () => {
    it.each(['write', 'paid', 'trade'] as const)(
        '%s tasks cannot be claimed without a recorded approval',
        (actionClass) => {
            const { runtime } = harness();
            const task = runtime.submit({
                idempotencyKey: `gate-${actionClass}`,
                specialist: 'planner',
                title: 'Sensitive',
                actionClass,
                maxRetries: 0,
            });
            expect(runtime.claimNext('worker-1')).toBeNull();
            expect(() => runtime.claimTask(task.id, 'worker-1')).toThrowError(
                expect.objectContaining({ code: 'approval-required' }),
            );
            // An approval for the wrong action class is refused outright.
            expect(() =>
                runtime.recordApproval({
                    id: `appr-wrong-${actionClass}`,
                    taskId: task.id,
                    actionClass: 'read',
                    approvedBy: 'owner',
                }),
            ).toThrow(WorkforceRuntimeError);

            runtime.recordApproval({
                id: `appr-${actionClass}`,
                taskId: task.id,
                actionClass,
                approvedBy: 'owner',
            });
            const claimed = runtime.claimTask(task.id, 'worker-1');
            expect(claimed.state).toBe('running');
            expect(runtime.listApprovals(task.id)).toHaveLength(1);
        },
    );
});

describe('lease, heartbeat, timeout and crash recovery', () => {
    it('expired lease is requeued on restart and can be claimed again', () => {
        const { runtime, advance, restart } = harness();
        const task = runtime.submit({
            idempotencyKey: 'crash-1',
            specialist: 'quant',
            title: 'Quant',
            maxRetries: 2,
        });
        const claimed = runtime.claimNext('worker-1', { leaseMs: 5_000 });
        expect(claimed?.lease?.workerId).toBe('worker-1');

        // Worker crashes: no heartbeat, no completion. Lease expires.
        advance(6_000);
        const recovered = restart();
        const after = recovered.getTask(task.id);
        expect(after?.state).toBe('queued');
        expect(after?.attempts).toBe(1);
        expect(after?.lease).toBeUndefined();
        expect(recovered.auditLog().some((entry) => entry.type === 'task-recovered')).toBe(true);

        advance(2_000); // retry backoff
        const reclaimed = recovered.claimNext('worker-2');
        expect(reclaimed?.attempts).toBe(2);
        expect(reclaimed?.lease?.workerId).toBe('worker-2');
    });

    it('heartbeat extends the lease and blocks other workers', () => {
        const { runtime, advance } = harness();
        const task = runtime.submit({
            idempotencyKey: 'hb-1',
            specialist: 'risk',
            title: 'Risk',
            maxRetries: 1,
        });
        runtime.claimNext('worker-1', { leaseMs: 5_000 });
        advance(4_000);
        const beaten = runtime.heartbeat(task.id, 'worker-1', { leaseMs: 5_000 });
        expect(Date.parse(beaten.lease?.expiresAt ?? '')).toBe(START + 9_000);
        expect(() => runtime.heartbeat(task.id, 'worker-2')).toThrowError(
            expect.objectContaining({ code: 'lease-not-held' }),
        );
        advance(4_000); // past the original expiry, within the extended one
        expect(runtime.recover()).toEqual([]);
        expect(runtime.getTask(task.id)?.state).toBe('running');
    });

    it('heartbeat after lease expiry is refused', () => {
        const { runtime, advance } = harness();
        const task = runtime.submit({
            idempotencyKey: 'hb-2',
            specialist: 'risk',
            title: 'Risk',
            maxRetries: 1,
        });
        runtime.claimNext('worker-1', { leaseMs: 5_000 });
        advance(5_000);
        expect(() => runtime.heartbeat(task.id, 'worker-1')).toThrowError(
            expect.objectContaining({ code: 'lease-expired' }),
        );
    });

    it('timeout deadline is not extended by heartbeat', () => {
        const { runtime, advance } = harness();
        const task = runtime.submit({
            idempotencyKey: 'timeout-1',
            specialist: 'quant',
            title: 'Quant',
            maxRetries: 0,
            timeoutMs: 8_000,
        });
        runtime.claimNext('worker-1', { leaseMs: 60_000 });
        advance(7_000);
        runtime.heartbeat(task.id, 'worker-1', { leaseMs: 60_000 });
        advance(2_000); // 9s > 8s timeout, lease still valid
        expect(runtime.recover()).toEqual([task.id]);
        // maxRetries 0: the timed-out attempt dead-letters.
        expect(runtime.getTask(task.id)?.state).toBe('dead-letter');
        expect(runtime.getTask(task.id)?.failureReason).toContain('timed out');
        expect(runtime.auditLog().some((entry) => entry.type === 'task-dead-lettered')).toBe(true);
    });
});

describe('retry, dead-letter and cancel', () => {
    it('retries are bounded by backoff and end in the dead-letter queue', () => {
        const { runtime, advance } = harness();
        const task = runtime.submit({
            idempotencyKey: 'retry-1',
            specialist: 'reconciliation',
            title: 'Reconcile',
            maxRetries: 1,
        });
        runtime.claimNext('worker-1');
        const requeued = runtime.fail(task.id, 'worker-1', 'source unavailable');
        expect(requeued.state).toBe('queued');
        expect(runtime.claimNext('worker-1')).toBeNull(); // backoff gate
        advance(1_001);
        const second = runtime.claimNext('worker-1');
        expect(second?.attempts).toBe(2);
        const dead = runtime.fail(task.id, 'worker-1', 'source unavailable again');
        expect(dead.state).toBe('dead-letter');
        expect(runtime.listDeadLetter().map((entry) => entry.id)).toEqual([task.id]);
        advance(60_000);
        expect(runtime.claimNext('worker-1')).toBeNull();
    });

    it('non-retryable failure dead-letters immediately', () => {
        const { runtime } = harness();
        const task = runtime.submit({
            idempotencyKey: 'retry-2',
            specialist: 'risk',
            title: 'Risk',
            maxRetries: 5,
        });
        runtime.claimNext('worker-1');
        const dead = runtime.fail(task.id, 'worker-1', 'invalid input', { retryable: false });
        expect(dead.state).toBe('dead-letter');
        expect(dead.attempts).toBe(1);
    });

    it('cancelling a running task voids its lease; terminal tasks refuse cancel', () => {
        const { runtime, nowIso } = harness();
        const task = runtime.submit({
            idempotencyKey: 'cancel-1',
            specialist: 'portfolio',
            title: 'P',
            maxRetries: 1,
        });
        runtime.claimNext('worker-1');
        const cancelled = runtime.cancel(task.id, 'owner withdrew the request');
        expect(cancelled.state).toBe('cancelled');
        expect(cancelled.lease).toBeUndefined();
        expect(() =>
            runtime.complete(task.id, 'worker-1', SPECIALIST_HANDLERS.portfolio(context(nowIso()))),
        ).toThrowError(expect.objectContaining({ code: 'invalid-state' }));
        expect(() => runtime.cancel(task.id, 'again')).toThrow(WorkforceRuntimeError);
        expect(runtime.claimNext('worker-1')).toBeNull();
    });

    it('cancelling a queued task removes it from claimable work', () => {
        const { runtime } = harness();
        const task = runtime.submit({
            idempotencyKey: 'cancel-2',
            specialist: 'planner',
            title: 'Plan',
            maxRetries: 0,
        });
        runtime.cancel(task.id, 'superseded');
        expect(runtime.claimNext('worker-1')).toBeNull();
        expect(runtime.auditLog().at(-1)?.type).toBe('task-cancelled');
    });
});

describe('JSON file persistence', () => {
    it('state survives restart, including approvals and audit', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pfo-workforce-'));
        const path = join(dir, 'runtime.json');
        const { runtime, restart, nowIso } = harness(createJsonFileWorkforceRuntimeStore(path));
        const task = runtime.submit({
            idempotencyKey: 'persist-1',
            specialist: 'planner',
            title: 'Plan',
            actionClass: 'write',
            maxRetries: 1,
        });
        runtime.recordApproval({
            id: 'appr-1',
            taskId: task.id,
            actionClass: 'write',
            approvedBy: 'owner',
        });
        runtime.runNext('worker-1', context(nowIso()));

        const reopened = restart();
        expect(reopened.getTask(task.id)?.state).toBe('completed');
        expect(reopened.listApprovals(task.id)).toHaveLength(1);
        expect(reopened.auditLog().map((entry) => entry.seq)).toEqual([1, 2, 3, 4]);
        // Atomic save leaves no temp files behind.
        expect(readdirSync(dir)).toEqual(['runtime.json']);
    });

    it('crash recovery works from the file store after lease expiry', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pfo-workforce-'));
        const path = join(dir, 'runtime.json');
        const { runtime, advance, restart } = harness(createJsonFileWorkforceRuntimeStore(path));
        const task = runtime.submit({
            idempotencyKey: 'persist-crash',
            specialist: 'chief-analyst',
            title: 'Synthesis',
            maxRetries: 1,
        });
        runtime.claimNext('worker-1', { leaseMs: 1_000 });
        advance(2_000);
        const reopened = restart();
        expect(reopened.getTask(task.id)?.state).toBe('queued');
        advance(2_000);
        expect(reopened.runNext('worker-2', null)?.state).toBe('completed');
        expect(reopened.getTask(task.id)?.result?.status).toBe('missing-data');
    });

    it('tampered file fails closed instead of resetting', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pfo-workforce-'));
        const path = join(dir, 'runtime.json');
        const { runtime } = harness(createJsonFileWorkforceRuntimeStore(path));
        runtime.submit({
            idempotencyKey: 'tamper-1',
            specialist: 'risk',
            title: 'Risk',
            maxRetries: 0,
        });
        const envelope = JSON.parse(readFileSync(path, 'utf8')) as {
            state: { tasks: Array<{ state: string }> };
        };
        const firstTask = envelope.state.tasks[0];
        if (firstTask !== undefined) {
            firstTask.state = 'completed'; // forge completion without fixing checksum
        }
        writeFileSync(path, JSON.stringify(envelope), 'utf8');
        expect(() =>
            createWorkforceRuntime({ store: createJsonFileWorkforceRuntimeStore(path) }),
        ).toThrowError(expect.objectContaining({ code: 'store-corrupt' }));
    });

    it('truncated file fails closed', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pfo-workforce-'));
        const path = join(dir, 'runtime.json');
        writeFileSync(path, '{"version":1,"checksum":"abc', 'utf8');
        expect(() =>
            createWorkforceRuntime({ store: createJsonFileWorkforceRuntimeStore(path) }),
        ).toThrowError(expect.objectContaining({ code: 'store-corrupt' }));
    });

    it('a failed save rolls back the in-memory mutation', () => {
        const inner = createInMemoryWorkforceRuntimeStore();
        let saves = 0;
        const flaky: WorkforceRuntimeStore = {
            load: () => inner.load(),
            save: (state) => {
                saves += 1;
                if (saves > 1) {
                    throw new Error('disk full');
                }
                inner.save(state);
            },
        };
        const { runtime } = harness(flaky);
        runtime.submit({
            idempotencyKey: 'rollback-1',
            specialist: 'risk',
            title: 'Risk',
            maxRetries: 0,
        });
        expect(() =>
            runtime.submit({
                idempotencyKey: 'rollback-2',
                specialist: 'risk',
                title: 'Risk 2',
                maxRetries: 0,
            }),
        ).toThrow('disk full');
        expect(runtime.listTasks()).toHaveLength(1);
    });
});

describe('specialist handlers', () => {
    it('every specialist reports missing data instead of inventing figures', () => {
        for (const specialist of SPECIALIST_IDS) {
            const handlerResult = SPECIALIST_HANDLERS[specialist](null);
            expect(handlerResult.status).toBe('missing-data');
            expect(handlerResult.missingData).toContain('financial-context');
            expect(Object.values(handlerResult.metrics)).toContain(null);
        }
    });

    it('handlers derive only from supplied figures', () => {
        const ctx = context(new Date(START).toISOString());
        expect(SPECIALIST_HANDLERS.risk(ctx).metrics['leverageBps']).toBe(2500);
        expect(SPECIALIST_HANDLERS.planner(ctx).metrics['goalRemainingPaise']).toBe(7_500_000);
        expect(SPECIALIST_HANDLERS.planner(ctx).metrics['goalFundedBps']).toBe(2500);
        expect(SPECIALIST_HANDLERS.reconciliation(ctx).metrics['netDifferencePaise']).toBe(10_000);
        expect(SPECIALIST_HANDLERS['data-quality'](ctx).metrics['presentSections']).toBe(7);
        expect(SPECIALIST_HANDLERS['chief-analyst'](ctx).status).toBe('ok');
        expect(SPECIALIST_HANDLERS.quant(ctx).missingData).toContain('licensed-price-series');
    });

    it('equity and mutual-fund handlers refuse to invent instrument classification', () => {
        const ctx = context(new Date(START).toISOString());
        for (const specialist of ['equity', 'mutual-fund'] as const) {
            const handlerResult = SPECIALIST_HANDLERS[specialist](ctx);
            expect(handlerResult.status).toBe('partial');
            expect(handlerResult.missingData).toContain('instrument-type-classification');
            expect(handlerResult.metrics['holdingCount']).toBe(1);
            expect(handlerResult.metrics['currentValuePaise']).toBeNull();
        }
    });

    it('runNext with no context completes as missing-data, never fabricated', () => {
        const { runtime } = harness();
        runtime.submit({
            idempotencyKey: 'noctx-1',
            specialist: 'data-quality',
            title: 'DQ',
            maxRetries: 0,
        });
        const done = runtime.runNext('worker-1', undefined);
        expect(done?.state).toBe('completed');
        expect(done?.result?.status).toBe('missing-data');
        expect(done?.result?.metrics['confidenceBps']).toBeNull();
    });
});
