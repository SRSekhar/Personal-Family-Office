import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
    WORKFORCE_ACTION_CLASSES, WORKFORCE_APPROVAL_REQUIRED_ACTION_CLASSES,
    WORKFORCE_AUDIT_EVENT_TYPES, WORKFORCE_ROLES, WORKFORCE_SPECIALIST_IDS,
    buildWorkforceContextView, buildWorkforceLiveView, buildWorkforceWorkflowsView,
} from './workforce-command-centre.js';

describe('AI workforce command centre (closure slice A, live)', () => {
    it('mirrors the Day 6 registry exactly: 15 roles, read-only defaults', async () => {
        const source = await readFile(
            new URL('../../packages/ai/src/workforce.ts', import.meta.url), 'utf8',
        );
        expect(WORKFORCE_ROLES).toHaveLength(15);
        expect(new Set(WORKFORCE_ROLES.map((role) => role.id)).size).toBe(15);
        for (const role of WORKFORCE_ROLES) {
            expect(source).toContain(`id: '${role.id}'`);
            expect(source).toContain(`displayName: '${role.displayName}'`);
            expect(source).toContain(role.description);
            for (const capability of role.capabilities) {
                expect(source).toContain(`'${capability}'`);
            }
            for (const permission of role.defaultToolPermissions) {
                expect(permission.access).toBe('read');
                expect(source).toContain(`'${permission.tool}'`);
            }
        }
    });

    it('mirrors the nine deterministic handler specialists from the runtime', async () => {
        const source = await readFile(
            new URL('../../packages/ai/src/workforce-runtime.ts', import.meta.url), 'utf8',
        );
        expect(WORKFORCE_SPECIALIST_IDS).toHaveLength(9);
        for (const specialist of WORKFORCE_SPECIALIST_IDS) {
            expect(source).toContain(`'${specialist}'`);
            expect(WORKFORCE_ROLES.map((role) => role.id)).toContain(specialist);
        }
    });

    it('renders persisted live state and labels handler-less roles registry-only', () => {
        const view = buildWorkforceLiveView({
            status: {
                paidAi: 'gated-off', liveTrading: 'disabled',
                taskCounts: { queued: 1, running: 0, completed: 1, cancelled: 0, 'dead-letter': 0 },
            },
            agents: WORKFORCE_ROLES.map((role) => ({
                ...role,
                handlerAvailable: WORKFORCE_SPECIALIST_IDS.includes(role.id),
                taskCounts: { queued: 0, running: 0, completed: 0, cancelled: 0, 'dead-letter': 0 },
            })),
            tasks: [{
                id: 'task-1', specialist: 'portfolio', title: 'Review drift',
                actionClass: 'write', state: 'queued', attempts: 0, maxRetries: 1,
                updatedAt: '2026-12-28T09:00:00+05:30',
            }],
            results: [{
                taskId: 'task-0', specialist: 'risk', title: 'Risk check',
                result: {
                    status: 'partial', findings: ['Concentration noted.'],
                    missingData: ['allocation'], evidenceRefs: ['ev:assets:record-asset-0'],
                },
            }],
            approvals: [{
                id: 'approval-1', taskId: 'task-1', actionClass: 'write',
                approvedBy: 'Sekhar', approvedAt: '2026-12-28T09:05:00+05:30',
            }],
            audit: [{
                seq: 1, at: '2026-12-28T09:00:00+05:30', type: 'task-submitted',
                actor: 'operator', taskId: 'task-1', detail: 'Task submitted.',
            }],
        });
        expect(view.disclosure).toContain('persist in the server-side');
        expect(view.disclosure).toContain('survive restart');
        expect(view.disclosure).toContain('no paid');
        expect(view.statusLine).toContain('paid AI gated-off');
        expect(view.registry).toHaveLength(15);
        expect(view.registry.filter((row) => row.handler.includes('submittable'))).toHaveLength(9);
        expect(view.registry.filter((row) => row.handler.includes('Registry only'))).toHaveLength(6);
        expect(view.tasks[0].canRun).toBe(true);
        expect(view.tasks[0].canApprove).toBe(true);
        expect(view.tasks[0].canCancel).toBe(true);
        expect(view.results[0].findings).toContain('Concentration noted.');
        expect(view.approvals[0].approvedBy).toBe('Sekhar');
        expect(view.audit[0].type).toBe('task-submitted');
    });

    it('labels an unavailable snapshot instead of inventing state', () => {
        const view = buildWorkforceLiveView({});
        expect(view.statusLine).toContain('unavailable');
        expect(view.tasksUnavailable).toBe(true);
        expect(view.tasks).toEqual([]);
        expect(view.results).toEqual([]);
        expect(view.registry).toHaveLength(15);
    });

    it('requires recorded approval for write, paid and trade only', () => {
        expect(WORKFORCE_ACTION_CLASSES).toEqual(['read', 'write', 'paid', 'trade']);
        expect(WORKFORCE_APPROVAL_REQUIRED_ACTION_CLASSES).toEqual(['write', 'paid', 'trade']);
        const view = buildWorkforceLiveView({});
        const byClass = Object.fromEntries(
            view.permissions.map((row) => [row.actionClass, row]),
        );
        expect(byClass.read.approvalRequired).toBe(false);
        expect(byClass.write.approvalRequired).toBe(true);
        expect(byClass.paid.detail).toContain('paid AI is gated off');
        expect(byClass.trade.detail).toContain('live trading is disabled');
    });

    it('surfaces the full Day 6 audit event vocabulary', async () => {
        const source = await readFile(
            new URL('../../packages/ai/src/workforce.ts', import.meta.url), 'utf8',
        );
        expect(WORKFORCE_AUDIT_EVENT_TYPES).toHaveLength(18);
        for (const eventType of WORKFORCE_AUDIT_EVENT_TYPES) {
            expect(source).toContain(`'${eventType}'`);
        }
    });

    it('builds context and workflow rows with provenance and missing data', () => {
        const contextView = buildWorkforceContextView({
            currency: 'INR', generatedAt: '2026-12-28T09:00:00+05:30',
            workspaceUpdatedAt: '2026-12-27T10:00:00+05:30', maxAgeDays: 7,
            confidence: { scoreBps: 5714, completenessBps: 5714, freshnessBps: 10000 },
            sections: [{
                kind: 'assets', itemCount: 1, asOf: '2026-12-27T09:00:00+05:30',
                stale: false, empty: false,
            }],
            missingData: [{ section: 'investments', reason: 'not-provided' }],
            provenance: [{
                evidenceId: 'ev:assets:record-asset-0', collection: 'records',
                source: 'manual-entry', quality: 'unverified', effectiveDate: null,
            }],
            provenanceTotal: 1, provenanceTruncated: false,
            warnings: [{ code: 'missing-collection', message: 'investments missing' }],
            disclosure: 'Built per request.',
        });
        expect(contextView.summary).toContain('confidence 5714 bps');
        expect(contextView.missingData).toEqual(['investments']);
        expect(contextView.provenance[0].effectiveDate).toBe('undated');
        const workflowRows = buildWorkforceWorkflowsView([{
            kind: 'goal-progress', status: 'ok', summary: 'On track',
            missingData: [], findings: [{ message: 'Education 25% funded.' }],
        }]);
        expect(workflowRows[0].missingData).toBe('none');
        expect(workflowRows[0].findings).toContain('25% funded');
    });

    it('mounts live controls with distinct names, compact nav and no HTML sinks', async () => {
        const source = await readFile(
            new URL('./workforce-command-centre.js', import.meta.url), 'utf8',
        );
        expect(source).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|XMLHttpRequest/);
        // Same-origin loopback workforce API only.
        const fetchTargets = [...source.matchAll(/fetch\(([^,)]+)/g)].map((match) => match[1]);
        expect(fetchTargets).toEqual(['path']);
        expect(source).toContain("'/api/v1/workforce/status'");
        expect(source).toContain("'/api/v1/workforce/tasks'");
        expect(source).toContain("'/api/v1/workforce/context'");
        expect(source).toContain("'/api/v1/workforce/workflows'");
        expect(source).toContain("section.id = 'workforce-command-centre'");
        expect(source).toContain("'AI workforce command centre'");
        expect(source).toContain("'Refresh workforce command centre'");
        expect(source).toContain("'Submit task'");
        expect(source).toContain("'Run next queued task'");
        expect(source).toContain("document.createTextNode(' AI workforce')");
        expect(source).toContain("section.style.overflowWrap = 'anywhere'");
        expect(source).toContain("td.style.whiteSpace = 'normal'");
        const ids = [...source.matchAll(/\.id = '([^']+)'/g)].map((match) => match[1]);
        expect(new Set(ids).size).toBe(ids.length);
        // Distinct from the AI command centre names/ids.
        const aiSource = await readFile(new URL('./ai-command-centre.js', import.meta.url), 'utf8');
        for (const id of ids) {
            expect(aiSource).not.toContain(`.id = '${id}'`);
        }
        expect(source).not.toContain("'Refresh AI command centre'");
    });
});
