import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
    WORKFORCE_ACTION_CLASSES, WORKFORCE_APPROVAL_REQUIRED_ACTION_CLASSES,
    WORKFORCE_AUDIT_EVENT_TYPES, WORKFORCE_ROLES, WORKFORCE_TASK_STATES,
    buildWorkforceCommandCentreView,
} from './workforce-command-centre.js';

describe('AI workforce command centre view (Day 9 slice C)', () => {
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

    it('labels every agent disabled and live state not recorded, never operating', () => {
        const view = buildWorkforceCommandCentreView();
        expect(view.persistedState).toBe('none-recorded-in-dashboard');
        expect(view.disclosure).toContain('no workforce state is persisted');
        expect(view.disclosure).toContain('every agent starts disabled');
        expect(view.disclosure).toContain('places an order or moves money');
        expect(view.registry).toHaveLength(15);
        for (const row of view.registry) {
            expect(row.status).toContain('Disabled (Day 6 default');
            for (const permission of row.defaultToolPermissions) {
                expect(permission).toMatch(/\(read\)$/);
            }
        }
        expect(view.tasks.map((row) => row.state)).toEqual(WORKFORCE_TASK_STATES);
        for (const row of view.tasks) {
            expect(row.status).toBe('No persisted tasks recorded in this dashboard');
        }
        expect(view.auditStatus).toContain('Append-only');
        expect(view.auditStatus).toContain('no audit entries are persisted');
    });

    it('requires recorded approval for write, paid and trade only', () => {
        expect(WORKFORCE_ACTION_CLASSES).toEqual(['read', 'write', 'paid', 'trade']);
        expect(WORKFORCE_APPROVAL_REQUIRED_ACTION_CLASSES).toEqual(['write', 'paid', 'trade']);
        const view = buildWorkforceCommandCentreView();
        const byClass = Object.fromEntries(
            view.permissions.map((row) => [row.actionClass, row]),
        );
        expect(byClass.read.approvalRequired).toBe(false);
        expect(byClass.write.approvalRequired).toBe(true);
        expect(byClass.paid.detail).toContain('paid providers remain gated off');
        expect(byClass.trade.detail).toContain('live trading remains disabled');
    });

    it('surfaces the full Day 6 audit event vocabulary', async () => {
        const source = await readFile(
            new URL('../../packages/ai/src/workforce.ts', import.meta.url), 'utf8',
        );
        expect(WORKFORCE_AUDIT_EVENT_TYPES).toHaveLength(18);
        for (const eventType of WORKFORCE_AUDIT_EVENT_TYPES) {
            expect(source).toContain(`'${eventType}'`);
        }
        const view = buildWorkforceCommandCentreView();
        expect(view.lifecycleNotes.join(' ')).toContain('Emergency suspension');
        expect(view.lifecycleNotes.join(' ')).toContain('no price or token count is estimated');
    });

    it('mounts with distinct names, compact nav and no HTML/network sinks', async () => {
        const source = await readFile(
            new URL('./workforce-command-centre.js', import.meta.url), 'utf8',
        );
        expect(source).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|fetch\(|XMLHttpRequest/);
        expect(source).toContain("section.id = 'workforce-command-centre'");
        expect(source).toContain("'AI workforce command centre'");
        expect(source).toContain("'Refresh workforce command centre'");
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
