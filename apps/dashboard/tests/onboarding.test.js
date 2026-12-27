import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { buildOnboardingChecklist } from '../onboarding.js';
import { IMPORT_ROUTES, groupImportRoutes } from '../mission6-view-data.js';

const dashboardRoot = new URL('../', import.meta.url);
const readDashboardFile = (name) => readFile(new URL(name, dashboardRoot), 'utf8');

const emptyPrivate = {
    workspace: 'private',
    privateAllowed: true,
    familyMembers: 0,
    familyAccounts: 0,
    investmentAccounts: 0,
    recordCount: 0,
    cashFlowCount: 0,
    goalCount: 0,
};
const stepById = (checklist, id) => checklist.steps.find((step) => step.id === id);

describe('onboarding checklist derivation', () => {
    it('starts empty in a fresh private workspace, member before account', () => {
        const checklist = buildOnboardingChecklist(emptyPrivate);
        expect(checklist.complete).toBe(false);
        expect(checklist.coreDone).toBe(1);
        expect(checklist.coreTotal).toBe(4);
        expect(checklist.nextStepId).toBe('family-member');
        expect(stepById(checklist, 'private-workspace').status).toBe('done');
        expect(stepById(checklist, 'account').detail).toContain('Add a family member and an institution first');
        expect(stepById(checklist, 'first-record').detail).toContain('not because the household is worth ₹0');
    });

    it('ticks steps only from actual counts and completes the core set', () => {
        const checklist = buildOnboardingChecklist({
            ...emptyPrivate,
            familyMembers: 2,
            familyAccounts: 1,
            recordCount: 3,
        });
        expect(checklist.complete).toBe(true);
        expect(checklist.nextStepId).toBeNull();
        expect(stepById(checklist, 'family-member').detail).toContain('2 members');
        expect(stepById(checklist, 'account').detail).toContain('1 family account');
        // Optional steps stay todo without blocking completion.
        expect(stepById(checklist, 'cash-flow').status).toBe('todo');
        expect(stepById(checklist, 'goal').optional).toBe(true);
    });

    it('accepts an investment-ledger account for the account step', () => {
        const checklist = buildOnboardingChecklist({
            ...emptyPrivate,
            familyMembers: 1,
            familyAccounts: 0,
            investmentAccounts: 2,
        });
        expect(stepById(checklist, 'account').status).toBe('done');
        expect(stepById(checklist, 'account').detail).toContain('2 investment-ledger accounts');
    });

    it('reports unreadable collections as unknown, never done or zero', () => {
        const checklist = buildOnboardingChecklist({
            ...emptyPrivate,
            familyMembers: null,
            familyAccounts: null,
            investmentAccounts: 0,
            recordCount: null,
            cashFlowCount: null,
            goalCount: null,
        });
        expect(stepById(checklist, 'family-member').status).toBe('unknown');
        // Family accounts unreadable and no ledger account: cannot rule one out.
        expect(stepById(checklist, 'account').status).toBe('unknown');
        expect(stepById(checklist, 'first-record').status).toBe('unknown');
        expect(checklist.complete).toBe(false);
    });

    it('never counts sample data, even if private counts are passed', () => {
        const checklist = buildOnboardingChecklist({
            workspace: 'demo',
            privateAllowed: true,
            familyMembers: 5,
            familyAccounts: 5,
            investmentAccounts: 5,
            recordCount: 6,
            cashFlowCount: 9,
            goalCount: 2,
        });
        expect(checklist.coreDone).toBe(0);
        expect(stepById(checklist, 'private-workspace').status).toBe('todo');
        expect(stepById(checklist, 'private-workspace').actions)
            .toEqual([{ label: 'Switch to your private workspace', action: 'switch-private' }]);
        for (const id of ['family-member', 'account', 'first-record', 'cash-flow', 'goal']) {
            expect(stepById(checklist, id).status).toBe('blocked');
            expect(stepById(checklist, id).detail).toContain('sample figures never count');
        }
    });

    it('blocks private entry on a hosted demo with local guidance, no switch action', () => {
        const checklist = buildOnboardingChecklist({ workspace: 'demo', privateAllowed: false });
        const step = stepById(checklist, 'private-workspace');
        expect(step.status).toBe('blocked');
        expect(step.detail).toContain('sample-only');
        expect(step.actions).toEqual([
            { label: 'See local workspace guidance in Settings', href: '#settings' },
        ]);
    });

    it('rejects invalid state instead of guessing', () => {
        expect(() => buildOnboardingChecklist(null)).toThrow(TypeError);
        expect(() => buildOnboardingChecklist({ workspace: 'other' })).toThrow(TypeError);
        expect(() => buildOnboardingChecklist({ ...emptyPrivate, recordCount: -1 })).toThrow(TypeError);
        expect(() => buildOnboardingChecklist({ ...emptyPrivate, goalCount: 1.5 })).toThrow(TypeError);
    });

    it('gives every step action a distinct accessible name', () => {
        const labels = buildOnboardingChecklist(emptyPrivate)
            .steps.flatMap((step) => step.actions.map((action) => action.label));
        expect(new Set(labels).size).toBe(labels.length);
    });
});

describe('import chooser routes', () => {
    it('groups every route exactly once, in chooser order', () => {
        const groups = groupImportRoutes();
        expect(groups.map((group) => group.id))
            .toEqual(['restore', 'household', 'investments', 'reconciliation', 'research']);
        const grouped = groups.flatMap((group) => group.routes.map((route) => route.id));
        expect(grouped.sort()).toEqual(IMPORT_ROUTES.map((route) => route.id).sort());
        for (const group of groups) {
            expect(group.title.length).toBeGreaterThan(0);
            expect(group.prompt.length).toBeGreaterThan(0);
        }
    });

    it('covers the previously unlisted importers and states replace-vs-append', () => {
        const byId = new Map(IMPORT_ROUTES.map((route) => [route.id, route]));
        for (const id of [
            'ledger-import', 'ledger-import-templates', 'cash-flow-backup', 'budget-backup',
            'dated-cash-flows', 'corporate-actions', 'correction-proposals', 'pending-review',
            'account-connections', 'account-sync-history', 'account-linking',
        ]) {
            expect(byId.has(id), id).toBe(true);
        }
        expect(byId.get('cash-flow-csv').note).toContain('Import CSV replaces');
        expect(byId.get('cash-flow-csv').note).toContain('Append CSV adds');
        expect(byId.get('records-csv').note).toContain('Replaces all');
        expect(byId.get('account-sync-history').note).toContain('Append-only');
        // The broker statement spreadsheet route is offered now that
        // the ledger importer accepts .xlsx end-to-end; it must carry
        // the statement-xlsx format guidance, and no other route may
        // offer .xlsx (no other importer accepts it).
        const xlsx = byId.get('statement-xlsx');
        expect(xlsx).toBeDefined();
        expect(xlsx.group).toBe('investments');
        expect(xlsx.anchor).toBe('#ledger-import');
        expect(xlsx.format).toContain('.xlsx');
        expect(xlsx.format).toContain('statement-xlsx');
        expect(xlsx.note).toContain('header in row 1');
        for (const route of IMPORT_ROUTES) {
            if (route.id !== 'statement-xlsx') {
                expect(route.format, route.id).not.toContain('.xlsx');
            }
        }
    });

    it('throws on a route naming an unknown group instead of dropping it', () => {
        expect(() => groupImportRoutes([{ id: 'x', group: 'nope' }])).toThrow(TypeError);
    });

    it('routes every chooser entry to a real section in the page', async () => {
        const html = await readDashboardFile('index.html');
        for (const route of IMPORT_ROUTES) {
            expect(html, route.id).toContain(`id="${route.anchor.slice(1)}"`);
        }
        const names = IMPORT_ROUTES.map((route) => route.name);
        expect(new Set(names).size).toBe(names.length);
    });
});

describe('onboarding and chooser wiring', () => {
    it('loads the checklist module and panel with live status', async () => {
        const html = await readDashboardFile('index.html');
        expect(html).toContain('<script type="module" src="./onboarding-workspace.js"></script>');
        for (const id of ['onboarding-checklist', 'onboarding-heading', 'onboarding-status', 'onboarding-intro', 'onboarding-steps', 'import-chooser-groups']) {
            expect(html).toContain(`id="${id}"`);
        }
        expect(html).toContain('href="#onboarding-checklist"');
        expect(html).toContain('What do you want to import?');
        expect(html).toContain('A broker statement spreadsheet (.xlsx) is accepted directly through the statement-xlsx route');
        expect(html).not.toContain('Spreadsheet (.xlsx) files are not accepted directly');
    });

    it('reads only validated private state and never fetches family data in sample mode', async () => {
        const module = await readDashboardFile('onboarding-workspace.js');
        expect(module).toContain('validateCashFlowEntries');
        expect(module).toContain('validateInvestmentLedgerCollections');
        expect(module).toContain('readSavedGoals');
        expect(module).toContain("fetch('/api/v1/family-wealth')");
        // Demo renders before any private read/fetch.
        expect(module.indexOf("workspace === 'demo'")).toBeLessThan(module.indexOf('await readFamilyCounts()'));
        expect(module).toContain("'pfo:workspace-updated'");
        expect(module).toContain("'pfo:cashflow-updated'");
        expect(module).not.toContain('innerHTML');
    });

    it('renders chooser cards with distinct importer link names', async () => {
        const module = await readDashboardFile('mission6-views.js');
        expect(module).toContain('renderImportChooser');
        expect(module).toContain("'Open importer: ' + route.name");
        expect(module).not.toContain("link.textContent = 'Open importer';");
    });

    it('wraps checklist and chooser to one column on narrow screens', async () => {
        const css = await readDashboardFile('styles.css');
        expect(css).toContain('.onboarding-steps,.import-chooser-cards{grid-template-columns:minmax(0,1fr)}');
        expect(css).toContain('.onboarding-panel{margin-bottom:17px');
    });
});
