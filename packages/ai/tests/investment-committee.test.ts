import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    assessCommittee,
    committeeBriefHash,
    committeeTaskId,
    committeeWorkflowHistory,
    createInMemoryCommitteeRecordStore,
    createInvestmentCommitteeRouteHandler,
    createJsonFileCommitteeRecordStore,
    getCommitteeRun,
    listCommitteeHistory,
    runCommittee,
    validateCommitteeBrief,
    CommitteeError,
    type CommitteeBrief,
} from '../src/investment-committee.js';
import {
    createInMemoryWorkforceRuntimeStore,
    createJsonFileWorkforceRuntimeStore,
    createWorkforceRuntime,
} from '../src/workforce-runtime.js';

const AT = '2026-12-28T04:00:00.000Z'; // 09:30 IST

function goodBrief(): CommitteeBrief {
    return {
        subject: { instrumentId: 'example-ltd', label: 'Example Ltd' },
        question: 'Should the family add to Example Ltd?',
        asOf: AT,
        evidence: [
            {
                id: 'ev-results',
                kind: 'fact',
                label: 'Audited results',
                sourceRef: 'annual-report',
                asOf: '2026-12-01T00:00:00.000Z',
            },
            {
                id: 'ev-statement',
                kind: 'fact',
                label: 'Portfolio statement',
                sourceRef: 'ledger',
                asOf: '2026-12-27T00:00:00.000Z',
            },
        ],
        assumptions: [
            {
                id: 'as-growth',
                statement: 'Caller assumes demand holds for one year.',
                evidenceRefs: ['ev-results'],
            },
        ],
        fundamentals: {
            periodLabel: 'FY2026',
            asOf: '2026-12-01T00:00:00.000Z',
            sourceRef: 'annual-report',
            revenuePaise: 10_000_000,
            profitPaise: 2_000_000,
            operatingCashflowPaise: 1_500_000,
            debtPaise: 1_000_000,
            equityPaise: 5_000_000,
        },
        valuation: {
            method: 'caller DCF range',
            asOf: '2026-12-20T00:00:00.000Z',
            sourceRef: 'research-note',
            pricePaise: 8_000,
            intrinsicLowPaise: 10_000,
            intrinsicHighPaise: 12_000,
        },
        portfolio: {
            asOf: '2026-12-27T00:00:00.000Z',
            sourceRef: 'ledger',
            totalValuePaise: 100_000_000,
            existingExposurePaise: 5_000_000,
            largestWeightBps: 1_500,
            assetsPaise: 120_000_000,
            liabilitiesPaise: 12_000_000,
        },
        proposedAmountPaise: 5_000_000,
        policy: {
            maxEvidenceAgeDays: 90,
            minConfidenceBps: 5_000,
            minProfitMarginBps: 1_000,
            maxDebtToEquityBps: 5_000,
            minValuationDiscountBps: 1_000,
            maxPositionBps: 2_000,
            maxLeverageBps: 3_000,
            maxLargestWeightBps: 2_500,
        },
    };
}

describe('investment committee assessment', () => {
    it('all seven roles support a complete brief under caller policy; advisory only', () => {
        const bundle = assessCommittee(goodBrief());
        expect(bundle.assessments.map((a) => a.role)).toEqual([
            'data-quality',
            'fundamental',
            'valuation',
            'risk',
            'portfolio-fit',
            'reviewer-challenge',
            'chief-analyst',
        ]);
        expect(bundle.assessments.every((a) => a.verdict === 'support')).toBe(true);
        expect(bundle.decision.recommendation).toBe('proceed');
        expect(bundle.decision.requiresOwnerApproval).toBe(true);
        expect(bundle.decision.executesTrades).toBe(false);
        expect(bundle.disagreements).toEqual([]);
        const fundamental = bundle.assessments[1];
        expect(fundamental?.metrics['profitMarginBps']).toBe(2_000);
        expect(fundamental?.metrics['debtToEquityBps']).toBe(2_000);
        expect(bundle.assessments[2]?.metrics['discountToLowBps']).toBe(2_000);
        expect(bundle.assessments[4]?.metrics['proFormaWeightBps']).toBe(1_000);
    });

    it('missing inputs defer, name the gaps, and invent nothing', () => {
        const bundle = assessCommittee({
            subject: { instrumentId: 'x', label: 'X' },
            question: 'Add?',
            asOf: AT,
            evidence: [],
            assumptions: [],
        });
        expect(bundle.decision.recommendation).toBe('defer-insufficient-data');
        expect(bundle.decision.missingData).toContain('fundamentals');
        expect(bundle.decision.missingData).toContain('valuation');
        expect(bundle.decision.missingData).toContain('portfolio');
        expect(bundle.assessments[2]?.metrics['discountToLowBps']).toBeNull();
        expect(bundle.decision.conditions.length).toBeGreaterThan(0);
    });

    it('absent policy: figures reported but support is never asserted', () => {
        const brief = goodBrief();
        const { policy: _policy, ...withoutPolicy } = brief;
        const bundle = assessCommittee(withoutPolicy);
        const substantive = bundle.assessments.slice(0, 5);
        expect(substantive.every((a) => a.verdict === 'caution')).toBe(true);
        expect(bundle.decision.recommendation).toBe('proceed-with-caution');
        expect(bundle.decision.missingData).toContain('policy.maxPositionBps');
    });

    it('opposition is preserved as disagreement and never overridden by chief', () => {
        const brief = goodBrief();
        const bundle = assessCommittee({
            ...brief,
            valuation: { ...brief.valuation, pricePaise: 15_000 },
        });
        expect(bundle.assessments[2]?.verdict).toBe('oppose');
        expect(bundle.decision.recommendation).toBe('do-not-proceed');
        expect(bundle.decision.dissentingRoles).toContain('valuation');
        expect(bundle.disagreements.length).toBeGreaterThan(0);
        expect(bundle.disagreements.map((d) => d.preserved)).toEqual(
            bundle.disagreements.map(() => true),
        );
        const reviewer = bundle.assessments[5];
        expect(reviewer?.challenges.some((c) => /disagree/i.test(c.statement))).toBe(true);
        expect(reviewer?.challenges.map((c) => c.status)).toEqual(
            reviewer?.challenges.map(() => 'open'),
        );
    });

    it('reviewer challenges unbacked assumptions, stale and non-fact evidence', () => {
        const brief = goodBrief();
        const bundle = assessCommittee({
            ...brief,
            evidence: [
                {
                    id: 'ev-old',
                    kind: 'estimate',
                    label: 'Old estimate',
                    sourceRef: 'note',
                    asOf: '2025-01-01T00:00:00.000Z',
                },
            ],
            assumptions: [{ id: 'as-x', statement: 'Unbacked.', evidenceRefs: [] }],
        });
        const reviewer = bundle.assessments[5];
        expect(reviewer?.verdict).toBe('caution');
        expect(reviewer?.challenges.map((c) => c.statement).join(' ')).toMatch(
            /no backing evidence/,
        );
        expect(reviewer?.challenges.map((c) => c.statement).join(' ')).toMatch(
            /classified as fact/,
        );
        expect(reviewer?.challenges.map((c) => c.statement).join(' ')).toMatch(/freshness policy/);
        expect(bundle.assessments[0]?.verdict).toBe('caution');
        expect(bundle.assessments[0]?.metrics['staleCount']).toBe(1);
    });

    it('future-dated evidence and policy breaches fail closed', () => {
        const brief = goodBrief();
        const future = assessCommittee({
            ...brief,
            evidence: [
                {
                    id: 'ev-future',
                    kind: 'fact',
                    label: 'From tomorrow',
                    sourceRef: 'note',
                    asOf: '2026-12-29T00:00:00.000Z',
                },
            ],
        });
        expect(future.assessments[0]?.metrics['futureDatedCount']).toBe(1);
        expect(future.assessments[0]?.verdict).toBe('caution');

        const breach = assessCommittee({
            ...brief,
            proposedAmountPaise: 50_000_000,
            portfolio: { ...brief.portfolio, liabilitiesPaise: 60_000_000 },
        });
        expect(breach.assessments[3]?.verdict).toBe('oppose'); // leverage 5000 > 3000
        expect(breach.assessments[4]?.verdict).toBe('oppose'); // pro-forma 5500 > 2000
        expect(breach.decision.recommendation).toBe('do-not-proceed');
    });

    it('validates briefs strictly', () => {
        expect(() => validateCommitteeBrief(null)).toThrow(CommitteeError);
        expect(() => validateCommitteeBrief({ ...goodBrief(), asOf: '28 Dec 2026' })).toThrow(
            /canonical/,
        );
        const brief = goodBrief();
        expect(() =>
            validateCommitteeBrief({
                ...brief,
                evidence: [brief.evidence[0], brief.evidence[0]],
            }),
        ).toThrow(/Duplicate evidence/);
        expect(() =>
            validateCommitteeBrief({
                ...brief,
                valuation: { ...brief.valuation, intrinsicLowPaise: 99_000 },
            }),
        ).toThrow(/must not exceed/);
    });
});

describe('investment committee persisted workflow', () => {
    it('runs through the workforce runtime, persists, replays idempotently after restart', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pfo-committee-'));
        const runtimePath = join(dir, 'workforce.json');
        const recordPath = join(dir, 'committee.json');
        const makeRuntime = (): ReturnType<typeof createWorkforceRuntime> =>
            createWorkforceRuntime({
                store: createJsonFileWorkforceRuntimeStore(runtimePath),
                now: () => AT,
            });
        const record = runCommittee({
            runtime: makeRuntime(),
            recordStore: createJsonFileCommitteeRecordStore(recordPath),
            runId: 'run-1',
            brief: goodBrief(),
            at: AT,
        });
        expect(record.status).toBe('completed');
        expect(record.taskIds).toHaveLength(7);
        expect(record.decision?.recommendation).toBe('proceed');

        // Restart both stores from disk: history survives, replay is a no-op.
        const runtime2 = makeRuntime();
        const store2 = createJsonFileCommitteeRecordStore(recordPath);
        const auditBefore = runtime2.auditLog().length;
        const replay = runCommittee({
            runtime: runtime2,
            recordStore: store2,
            runId: 'run-1',
            brief: goodBrief(),
            at: AT,
        });
        expect(replay.briefHash).toBe(record.briefHash);
        expect(runtime2.auditLog()).toHaveLength(auditBefore);
        expect(listCommitteeHistory(store2)).toHaveLength(1);
        expect(getCommitteeRun(store2, 'run-1').decision?.recommendation).toBe('proceed');

        const history = committeeWorkflowHistory(runtime2, 'run-1');
        expect(history.tasks).toHaveLength(7);
        expect(history.tasks.every((task) => task.state === 'completed')).toBe(true);
        expect(history.tasks[0]?.result?.findings[0]).toMatch(/verdict=support/);
        expect(history.audit.some((entry) => entry.type === 'task-completed')).toBe(true);

        // Same run id, different brief: conflict, history untouched.
        expect(() =>
            runCommittee({
                runtime: runtime2,
                recordStore: store2,
                runId: 'run-1',
                brief: { ...goodBrief(), question: 'Different question?' },
                at: AT,
            }),
        ).toThrow(/different brief/);
    });

    it('resumes a queued role left by a crashed attempt', () => {
        const runtime = createWorkforceRuntime({
            store: createInMemoryWorkforceRuntimeStore(),
            now: () => AT,
        });
        const brief = goodBrief();
        // Simulate a crash after submitting (not completing) role one:
        // runCommittee must claim and complete the existing task.
        runtime.submit({
            id: committeeTaskId('run-resume', 'data-quality'),
            idempotencyKey: `committee:run-resume:data-quality:${committeeBriefHash(brief)}`,
            specialist: 'data-quality',
            title: `Investment committee data-quality for ${brief.subject.label} (run-resume)`,
            actionClass: 'read',
            maxRetries: 2,
            at: AT,
        });
        const record = runCommittee({
            runtime,
            recordStore: createInMemoryCommitteeRecordStore(),
            runId: 'run-resume',
            brief,
            at: AT,
        });
        expect(record.status).toBe('completed');
        expect(runtime.listTasks('completed')).toHaveLength(7);
    });

    it('a cancelled role task fails closed with a persisted partial record', () => {
        const runtime = createWorkforceRuntime({
            store: createInMemoryWorkforceRuntimeStore(),
            now: () => AT,
        });
        const store = createInMemoryCommitteeRecordStore();
        const brief = goodBrief();
        const taskId = committeeTaskId('run-cancelled', 'valuation');
        runtime.submit({
            id: taskId,
            idempotencyKey: `committee:run-cancelled:valuation:${committeeBriefHash(brief)}`,
            specialist: 'equity',
            title: `Investment committee valuation for ${brief.subject.label} (run-cancelled)`,
            actionClass: 'read',
            maxRetries: 2,
            at: AT,
        });
        runtime.cancel(taskId, 'owner stopped it', { at: AT });
        expect(() =>
            runCommittee({ runtime, recordStore: store, runId: 'run-cancelled', brief, at: AT }),
        ).toThrow(/cancelled/);
        const partial = getCommitteeRun(store, 'run-cancelled');
        expect(partial.status).toBe('partial');
        expect(partial.decision).toBeNull();
        expect(partial.assessments.map((a) => a.role)).toEqual(['data-quality', 'fundamental']);
    });

    it('tampered record store is refused, never reset', () => {
        const dir = mkdtempSync(join(tmpdir(), 'pfo-committee-tamper-'));
        const recordPath = join(dir, 'committee.json');
        const runtime = createWorkforceRuntime({
            store: createInMemoryWorkforceRuntimeStore(),
            now: () => AT,
        });
        runCommittee({
            runtime,
            recordStore: createJsonFileCommitteeRecordStore(recordPath),
            runId: 'run-tamper',
            brief: goodBrief(),
            at: AT,
        });
        const raw = readFileSync(recordPath, 'utf8').replace('proceed', 'proceed-with-caution');
        writeFileSync(recordPath, raw, 'utf8');
        expect(() => createJsonFileCommitteeRecordStore(recordPath).load()).toThrow(/corrupt/);
    });

    it('route handler: roles, create, list, get, history, errors', () => {
        const runtime = createWorkforceRuntime({
            store: createInMemoryWorkforceRuntimeStore(),
            now: () => AT,
        });
        const handle = createInvestmentCommitteeRouteHandler({
            runtime,
            recordStore: createInMemoryCommitteeRecordStore(),
            now: () => AT,
        });
        expect(handle({ method: 'GET', path: '/api/v1/investment-committee/roles' }).status).toBe(
            200,
        );
        const created = handle({
            method: 'POST',
            path: '/api/v1/investment-committee/runs',
            body: { runId: 'run-route', brief: goodBrief() },
        });
        expect(created.status).toBe(201);
        expect(handle({ method: 'GET', path: '/api/v1/investment-committee/runs' }).status).toBe(
            200,
        );
        expect(
            handle({ method: 'GET', path: '/api/v1/investment-committee/runs/run-route' }).status,
        ).toBe(200);
        const history = handle({
            method: 'GET',
            path: '/api/v1/investment-committee/runs/run-route/history',
        });
        expect(history.status).toBe(200);
        expect((history.body as { tasks: unknown[] }).tasks).toHaveLength(7);
        expect(
            handle({ method: 'GET', path: '/api/v1/investment-committee/runs/nope' }).status,
        ).toBe(404);
        expect(
            handle({
                method: 'POST',
                path: '/api/v1/investment-committee/runs',
                body: { runId: 'bad', brief: { nope: true } },
            }).status,
        ).toBe(400);
        expect(handle({ method: 'GET', path: '/api/v1/other' }).status).toBe(404);
    });
});
